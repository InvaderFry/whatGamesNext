import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const settings = new Map<string, string>();
vi.mock("../lib/settings.js", () => ({
  getSetting: (key: string) => settings.get(key) ?? "",
}));

const { lookupIgdb, toGameData, resetIgdbTokenForTests, fetchConsoleCatalogue } =
  await import("./igdb.js");

const HADES = {
  id: 113112,
  name: "Hades",
  first_release_date: 1600300800, // 2020-09-17
  aggregated_rating: 93.4,
  rating: 90.6,
  genres: [
    { name: "Role-playing (RPG)" },
    { name: "Hack and slash/Beat 'em up" },
    { name: "Indie" },
  ],
  themes: [{ name: "Action" }, { name: "Fantasy" }],
  keywords: [{ name: "roguelike" }, { name: "Roguelike" }],
  game_modes: [{ name: "Single player" }],
  cover: { image_id: "co39vc" },
  external_games: [
    { uid: "1145360", url: "https://store.steampowered.com/app/1145360", external_game_source: 1 },
    { uid: "2045112", url: "https://www.gog.com/game/hades", external_game_source: 5 },
  ],
};

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

let fetchMock: ReturnType<typeof vi.fn>;

beforeEach(() => {
  settings.clear();
  settings.set("igdb_client_id", "client");
  settings.set("igdb_client_secret", "secret");
  resetIgdbTokenForTests();
  fetchMock = vi.fn();
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

/** Route the mocked fetch: Twitch login answers with a token, IGDB with `games`. */
function respond(games: (body: string) => unknown[]) {
  fetchMock.mockImplementation(async (url: string | URL, init?: RequestInit) => {
    if (String(url).startsWith("https://id.twitch.tv/")) {
      return json({ access_token: "tok", expires_in: 5000000, token_type: "bearer" });
    }
    return json(games(String(init?.body ?? "")));
  });
}

describe("toGameData", () => {
  it("maps IGDB's genre names onto the app's vocabulary and gathers tags", () => {
    const d = toGameData(HADES);
    expect(d.genres).toEqual(["RPG", "Action", "Indie"]);
    // Game modes first, then themes and keywords, case-insensitively once each.
    expect(d.tags).toEqual(["Single player", "Action", "Fantasy", "roguelike"]);
    expect(d.criticRating).toBe(93);
    expect(d.userRating).toBe(91);
    expect(d.releaseDate).toBe("2020-09-17");
    expect(d.coverUrl).toBe("https://images.igdb.com/igdb/image/upload/t_cover_big/co39vc.jpg");
    expect(d.steamAppid).toBe(1145360);
  });

  it("keeps a difficulty hint that the broad genre would lose", () => {
    const d = toGameData({ id: 1, name: "VN", genres: [{ name: "Visual Novel" }] });
    expect(d.tags).toContain("visual novel");
  });

  it("returns nulls when IGDB has no rating, date, cover or Steam link", () => {
    const d = toGameData({ id: 1, name: "Bare" });
    expect(d).toMatchObject({
      criticRating: null,
      userRating: null,
      releaseDate: null,
      coverUrl: null,
      steamAppid: null,
      genres: [],
      tags: [],
    });
  });
});

describe("lookupIgdb", () => {
  it("logs in once and sends the credentials IGDB expects", async () => {
    respond(() => [HADES]);
    await lookupIgdb("Hades", null);
    await lookupIgdb("Hades", null);

    const logins = fetchMock.mock.calls.filter(([u]) => String(u).startsWith("https://id.twitch"));
    expect(logins).toHaveLength(1);
    const [, init] = fetchMock.mock.calls.find(([u]) => String(u).includes("api.igdb.com"))!;
    expect(init.headers).toMatchObject({ "Client-ID": "client", Authorization: "Bearer tok" });
  });

  it("matches a Steam game exactly by its appid", async () => {
    respond((body) => (body.includes("where external_games.uid") ? [HADES] : []));
    const d = await lookupIgdb("Hades", 1145360);
    expect(d?.igdbId).toBe(113112);
    expect(d?.match).toEqual({ by: "steam_appid", name: "Hades" });
    // One exact query, no title search needed.
    const queries = fetchMock.mock.calls.filter(([u]) => String(u).includes("api.igdb.com"));
    expect(queries).toHaveLength(1);
  });

  it("ignores a game that only shares the number on another store", async () => {
    const other = {
      ...HADES,
      id: 9,
      name: "Something Else",
      external_games: [
        { uid: "1145360", url: "https://www.gog.com/game/other", external_game_source: 5 },
      ],
    };
    respond((body) => (body.includes("where external_games.uid") ? [other] : [HADES]));
    const d = await lookupIgdb("Hades", 1145360);
    // Fell through to the title search and found the real one, and says so.
    expect(d?.igdbId).toBe(113112);
    expect(d?.match).toEqual({ by: "title", name: "Hades", similarity: 1 });
  });

  it("searches by title, escaping quotes", async () => {
    respond(() => [HADES]);
    await lookupIgdb('The "Hades" Game', null);
    const [, init] = fetchMock.mock.calls.find(([u]) => String(u).includes("api.igdb.com"))!;
    expect(init.body).toContain('search "The \\"Hades\\" Game";');
  });

  it("reports how close a title match was", async () => {
    respond(() => [{ ...HADES, name: "Hades: Battle Out of Hell" }]);
    const d = await lookupIgdb("Hades Battle Out of Hel", null);
    expect(d?.match?.by).toBe("title");
    expect(d?.match?.name).toBe("Hades: Battle Out of Hell");
    expect(d?.match?.similarity).toBeGreaterThan(0.9);
    expect(d?.match?.similarity).toBeLessThan(1);
  });

  it("returns null when nothing is a confident match", async () => {
    respond(() => [{ ...HADES, name: "Completely Different" }]);
    expect(await lookupIgdb("Hades", null)).toBeNull();
  });

  it("logs in again once when the token is rejected", async () => {
    let igdbCalls = 0;
    fetchMock.mockImplementation(async (url: string | URL) => {
      if (String(url).startsWith("https://id.twitch.tv/")) {
        return json({ access_token: "tok", expires_in: 5000000 });
      }
      igdbCalls++;
      return igdbCalls === 1 ? json({ message: "Authorization Failure" }, 401) : json([HADES]);
    });
    expect((await lookupIgdb("Hades", null))?.igdbId).toBe(113112);
  });

  it("throws on bad credentials rather than reporting no match", async () => {
    fetchMock.mockResolvedValue(json({ message: "invalid client secret" }, 403));
    await expect(lookupIgdb("Hades", null)).rejects.toThrow(/IGDB login failed/);
  });

  it("throws without credentials", async () => {
    settings.clear();
    await expect(lookupIgdb("Hades", null)).rejects.toThrow(/IGDB Client ID/);
  });
});

describe("lookupIgdb for a console game", () => {
  const RE4_WII = { ...HADES, id: 9726, name: "Resident Evil 4: Wii Edition", external_games: [] };

  it("fetches a shelf game's own IGDB entry by id, without a title search", async () => {
    respond((body) => (body.includes("where id = 9726") ? [RE4_WII] : [HADES]));
    const d = await lookupIgdb("Resident Evil 4: Wii Edition", null, {
      platform: "wii",
      igdbId: 9726,
    });
    expect(d?.igdbId).toBe(9726);
    expect(d?.match).toEqual({ by: "igdb_id", name: "Resident Evil 4: Wii Edition" });
    const queries = fetchMock.mock.calls.filter(([u]) => String(u).includes("api.igdb.com"));
    expect(queries).toHaveLength(1);
  });

  it("searches only that console for a pasted game", async () => {
    respond(() => [RE4_WII]);
    await lookupIgdb("Resident Evil 4: Wii Edition", null, { platform: "gamecube", igdbId: null });
    const [, init] = fetchMock.mock.calls.find(([u]) => String(u).includes("api.igdb.com"))!;
    expect(init.body).toContain("where version_parent = null & platforms = (21);");
  });

  it("leaves a PC search unfiltered", async () => {
    respond(() => [HADES]);
    await lookupIgdb("Hades", null);
    const [, init] = fetchMock.mock.calls.find(([u]) => String(u).includes("api.igdb.com"))!;
    expect(init.body).toContain("where version_parent = null;");
  });
});

describe("fetchConsoleCatalogue", () => {
  const page = (from: number, n: number) =>
    Array.from({ length: n }, (_, i) => ({ id: from + i, name: `Game ${from + i}` }));

  /** IGDB pages by offset; answer each with the games at that offset out of `total`. */
  function catalogueOf(total: number, fail?: (offset: number) => Response | null) {
    fetchMock.mockImplementation(async (url: string | URL, init?: RequestInit) => {
      if (String(url).startsWith("https://id.twitch.tv/")) {
        return json({ access_token: "tok", expires_in: 5000000 });
      }
      const offset = Number(/offset (\d+);/.exec(String(init?.body))?.[1] ?? 0);
      const failure = fail?.(offset);
      if (failure) return failure;
      return json(page(offset, Math.max(0, Math.min(500, total - offset))));
    });
  }

  it("asks for main Wii and GameCube entries and pages until a short page", async () => {
    catalogueOf(1203);
    const games = await fetchConsoleCatalogue({ pageGapMs: 0 });
    expect(games).toHaveLength(1203);
    const bodies = fetchMock.mock.calls
      .filter(([u]) => String(u).includes("api.igdb.com"))
      .map(([, init]) => String(init.body));
    expect(bodies).toHaveLength(3);
    expect(bodies[0]).toContain("where platforms = (5,21) & version_parent = null;");
    expect(bodies[0]).toContain("sort id asc; limit 500; offset 0;");
    expect(bodies[2]).toContain("offset 1000;");
  });

  it("fails as a whole when one page fails, so nothing half-fetched is used", async () => {
    catalogueOf(1203, (offset) => (offset === 500 ? json({ message: "oops" }, 500) : null));
    await expect(fetchConsoleCatalogue({ pageGapMs: 0 })).rejects.toThrow(/IGDB API error 500/);
  });

  it("waits out a rate limit and asks for the same page again", async () => {
    let limited = false;
    catalogueOf(600, (offset) => {
      if (offset === 500 && !limited) {
        limited = true;
        return json({ message: "Too Many Requests" }, 429);
      }
      return null;
    });
    expect(await fetchConsoleCatalogue({ pageGapMs: 0 })).toHaveLength(600);
  });
});
