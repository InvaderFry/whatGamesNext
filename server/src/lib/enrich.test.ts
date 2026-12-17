import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import Database from "better-sqlite3";
import { setDbForTests, getDb, type GameRow } from "../db.js";
import { applyShelfFill, classifyCatalogue, planShelfFill } from "./shelfIgdb.js";
import { ratedWiiGame } from "./fixtures/igdbConsoleCatalogue.js";

// Settings are mocked rather than written to the test database so a developer's
// real .env (which dotenv loads as a fallback) can't leak into these tests.
const settings = new Map<string, string>();
vi.mock("./settings.js", () => ({
  getSetting: (key: string) => settings.get(key) ?? "",
}));
vi.mock("../sources/igdb.js", async (importOriginal) => ({
  // The platform ids are real: lib/shelfIgdb.ts reads them to fill the shelf.
  IGDB_PLATFORM: (await importOriginal<typeof import("../sources/igdb.js")>()).IGDB_PLATFORM,
  lookupIgdb: vi.fn(),
  igdbConfigured: () => !!(settings.get("igdb_client_id") && settings.get("igdb_client_secret")),
}));
vi.mock("../sources/rawg.js", () => ({ lookupRawg: vi.fn() }));
vi.mock("../sources/hltb.js", () => ({ lookupHltb: vi.fn() }));
vi.mock("../sources/steam.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../sources/steam.js")>()),
  fetchReviewSummary: vi.fn(),
  fetchStoreDetails: vi.fn(),
}));

const { lookupIgdb } = vi.mocked(await import("../sources/igdb.js"));
const { lookupRawg } = vi.mocked(await import("../sources/rawg.js"));
const { lookupHltb } = vi.mocked(await import("../sources/hltb.js"));
const { fetchReviewSummary, fetchStoreDetails } = vi.mocked(await import("../sources/steam.js"));
const {
  startEnrichment,
  getEnrichProgress,
  getLastRun,
  getInterruptedRun,
  retryFailed,
  refreshAll,
  cancelEnrichment,
  startLengthsRetry,
  refreshGame,
} = await import("./enrich.js");
const { sourcesFor } = await import("./provenance.js");

function seed(games: Partial<GameRow>[]) {
  const insert = getDb().prepare(`
    INSERT INTO games (title, normalized_title, store, steam_appid, metacritic,
      hltb_main, steam_review_pct, enrich_status, genres, tags)
    VALUES (@title, @norm, @store, @appid, @metacritic, @hltb_main, @pct, @enrich_status,
      @genres, @tags)
  `);
  for (const g of games) {
    insert.run({
      title: g.title,
      norm: (g.title ?? "").toLowerCase(),
      store: g.store ?? "steam",
      genres: g.genres ?? "[]",
      tags: g.tags ?? "[]",
      appid: g.steam_appid ?? null,
      metacritic: g.metacritic ?? null,
      hltb_main: g.hltb_main ?? null,
      pct: g.steam_review_pct ?? null,
      enrich_status: g.enrich_status ?? "pending",
    });
  }
}

function row(title: string): GameRow {
  return getDb().prepare("SELECT * FROM games WHERE title = ?").get(title) as GameRow;
}

/** Start the queue and let its inter-request sleeps run to completion. */
async function runQueue() {
  const result = startEnrichment();
  await vi.runAllTimersAsync();
  return result;
}

beforeEach(() => {
  vi.useFakeTimers();
  setDbForTests(new Database(":memory:"));
  settings.clear();
  lookupIgdb.mockReset();
  lookupRawg.mockReset();
  lookupHltb.mockReset();
  fetchReviewSummary.mockReset();
  fetchStoreDetails.mockReset();
  lookupIgdb.mockResolvedValue(null);
  lookupRawg.mockResolvedValue(null);
  lookupHltb.mockResolvedValue(null);
  fetchReviewSummary.mockResolvedValue({ reviewPct: null, reviewCount: null });
  fetchStoreDetails.mockResolvedValue(null);
});

function useIgdb() {
  settings.set("igdb_client_id", "id");
  settings.set("igdb_client_secret", "secret");
}

const HADES_IGDB = {
  igdbId: 113112,
  criticRating: 93,
  userRating: 91,
  genres: ["RPG", "Indie"],
  tags: ["Single player", "roguelike"],
  releaseDate: "2020-09-17",
  coverUrl: "https://images.igdb.com/igdb/image/upload/t_cover_big/abc.jpg",
  steamAppid: 1145360,
};

afterEach(() => {
  vi.useRealTimers();
});

describe("startEnrichment", () => {
  it("does nothing when there is no pending work", async () => {
    seed([{ title: "Hades", enrich_status: "done" }]);
    expect(await runQueue()).toEqual({ started: false });
  });

  it("stores data from every source and marks the game done", async () => {
    settings.set("rawg_api_key", "key");
    seed([{ title: "Hades", steam_appid: 1145360 }]);
    lookupRawg.mockResolvedValue({
      rawgId: 7,
      metacritic: 93,
      rating: 4.5,
      genres: ["Action"],
      tags: ["Roguelite"],
      releaseDate: "2020-09-17",
      coverUrl: "https://example.com/hades.jpg",
    });
    lookupHltb.mockResolvedValue({ main: 21, extra: 44, completionist: 96 });
    fetchReviewSummary.mockResolvedValue({ reviewPct: 98, reviewCount: 250000 });

    await runQueue();

    const g = row("Hades");
    expect(g.enrich_status).toBe("done");
    expect(g.metacritic).toBe(93);
    expect(g.hltb_main).toBe(21);
    expect(g.steam_review_pct).toBe(98);
    expect(JSON.parse(g.genres)).toEqual(["Action"]);
    expect(g.difficulty).not.toBeNull();
    expect(getEnrichProgress()).toMatchObject({ running: false, done: 1, failed: 0 });
  });

  it("leaves games pending when no ratings source is set, but still saves keyless data", async () => {
    seed([{ title: "Hades", steam_appid: 1145360 }]);
    lookupHltb.mockResolvedValue({ main: 21, extra: 44, completionist: 96 });
    fetchReviewSummary.mockResolvedValue({ reviewPct: 98, reviewCount: 250000 });

    await runQueue();

    const g = row("Hades");
    // 'done' here would strand the game forever: only failures are requeued, so
    // adding IGDB credentials later could never backfill its rating.
    expect(g.enrich_status).toBe("pending");
    expect(lookupIgdb).not.toHaveBeenCalled();
    expect(lookupRawg).not.toHaveBeenCalled();
    expect(g.hltb_main).toBe(21);
    expect(g.steam_review_pct).toBe(98);
  });

  it("keeps existing data when a source is down instead of wiping it", async () => {
    settings.set("rawg_api_key", "key");
    seed([
      { title: "Hades", steam_appid: 1145360, metacritic: 93, hltb_main: 21, steam_review_pct: 98 },
    ]);
    lookupRawg.mockRejectedValue(new Error("RAWG API error 503"));
    lookupHltb.mockRejectedValue(new Error("HLTB search 500"));
    fetchReviewSummary.mockRejectedValue(new Error("steam down"));

    await runQueue();

    const g = row("Hades");
    expect(g.metacritic).toBe(93);
    expect(g.hltb_main).toBe(21);
    expect(g.steam_review_pct).toBe(98);
  });

  it("leaves a game pending when RAWG errors, rather than calling it done", async () => {
    settings.set("rawg_api_key", "expired");
    seed([{ title: "Hades", steam_appid: 1145360 }]);
    lookupRawg.mockRejectedValue(new Error("RAWG API error 401"));
    lookupHltb.mockResolvedValue({ main: 21, extra: 44, completionist: 96 });
    fetchReviewSummary.mockResolvedValue({ reviewPct: 98, reviewCount: 250000 });

    await runQueue();

    const g = row("Hades");
    // The whole point: a dead key must not look like a finished game, or the
    // rating never gets fetched again without someone finding Refresh all.
    expect(g.enrich_status).toBe("pending");
    expect(g.metacritic).toBeNull();
    // The keyless sources still ran and their data was kept.
    expect(g.hltb_main).toBe(21);
    expect(g.steam_review_pct).toBe(98);
    expect(getEnrichProgress().lastError).toContain("401");
  });

  it("marks a game done when RAWG has simply never heard of it", async () => {
    settings.set("rawg_api_key", "key");
    seed([{ title: "Some Itch Jam Game" }]);
    // null is a searched-and-found-nothing answer, not a failure. Retrying it
    // forever would mean a library that can never finish enriching.
    lookupRawg.mockResolvedValue(null);

    await runQueue();

    expect(row("Some Itch Jam Game").enrich_status).toBe("done");
    expect(getEnrichProgress().rawgUnavailable).toBe(false);
  });

  it("stops calling RAWG once it has failed enough times in a row", async () => {
    settings.set("rawg_api_key", "expired");
    const titles = Array.from({ length: 12 }, (_, i) => `Game ${i}`);
    seed(titles.map((title) => ({ title })));
    lookupRawg.mockRejectedValue(new Error("RAWG API error 401"));

    await runQueue();

    expect(getEnrichProgress().rawgUnavailable).toBe(true);
    // Not an exact count: three games are in flight at once, so a couple more
    // calls are already committed by the time the third failure trips the
    // breaker. What matters is that it stops well short of the whole library.
    expect(lookupRawg.mock.calls.length).toBeLessThan(titles.length);
    // Every game stays pending, including the ones the breaker skipped outright.
    for (const title of titles) {
      expect(row(title).enrich_status).toBe("pending");
    }
  });

  it("records a failure without stopping the rest of the queue", async () => {
    settings.set("rawg_api_key", "key");
    seed([{ title: "Broken" }, { title: "Fine" }]);
    // All three sources are caught softly inside enrichOne, so the only way to
    // reach the failure branch is a game whose stored genres JSON won't parse.
    getDb().prepare("UPDATE games SET genres = '{oops' WHERE title = 'Broken'").run();

    await runQueue();

    expect(row("Broken").enrich_status).toBe("failed");
    expect(row("Broken").enrich_error).toBeTruthy();
    expect(row("Fine").enrich_status).toBe("done");
    expect(getEnrichProgress()).toMatchObject({ done: 1, failed: 1 });
  });

  it("stops calling HLTB after three consecutive failures", async () => {
    settings.set("rawg_api_key", "key");
    seed([{ title: "A" }, { title: "B" }, { title: "C" }, { title: "D" }, { title: "E" }]);
    lookupHltb.mockRejectedValue(new Error("HLTB search 403"));

    await runQueue();

    expect(getEnrichProgress().hltbUnavailable).toBe(true);
    // The reason is kept, so the UI can say more than "unreachable".
    expect(getEnrichProgress().hltbError).toBe("HLTB search 403");
    expect(lookupHltb).toHaveBeenCalledTimes(3);
    // A dead length source must not fail the games themselves.
    expect(row("E").enrich_status).toBe("done");
  });
});

describe("IGDB + Steam, with RAWG as the backup", () => {
  it("takes ratings and tags from IGDB and Metacritic from Steam, without asking RAWG", async () => {
    useIgdb();
    settings.set("rawg_api_key", "key");
    seed([{ title: "Hades", steam_appid: 1145360 }]);
    lookupIgdb.mockResolvedValue(HADES_IGDB);
    fetchStoreDetails.mockResolvedValue({
      metacritic: 93,
      genres: ["Action", "Indie"],
      tags: ["Single-player"],
      releaseDate: "2020-09-17",
    });
    fetchReviewSummary.mockResolvedValue({ reviewPct: 98, reviewCount: 250000 });

    await runQueue();

    const g = row("Hades");
    expect(g.enrich_status).toBe("done");
    expect(lookupIgdb).toHaveBeenCalledWith("Hades", 1145360);
    // IGDB answered, so the backup is never bothered.
    expect(lookupRawg).not.toHaveBeenCalled();
    expect(g.igdb_id).toBe(113112);
    expect(g.igdb_critic_rating).toBe(93);
    expect(g.igdb_user_rating).toBe(91);
    expect(g.metacritic).toBe(93);
    expect(g.steam_review_pct).toBe(98);
    // Both sources' genres, once each.
    expect(JSON.parse(g.genres)).toEqual(["RPG", "Indie", "Action"]);
    expect(JSON.parse(g.tags)).toEqual(["Single player", "roguelike", "Single-player"]);
    expect(g.release_date).toBe("2020-09-17");
    // Owned on Steam already, so there is nothing to link.
    expect(g.steam_link_appid).toBeNull();
  });

  it("links an Epic game to Steam through IGDB without claiming it's owned there", async () => {
    useIgdb();
    seed([{ title: "Hades", store: "epic" }]);
    lookupIgdb.mockResolvedValue(HADES_IGDB);
    fetchStoreDetails.mockResolvedValue({
      metacritic: 93,
      genres: ["Action"],
      tags: [],
      releaseDate: null,
    });
    fetchReviewSummary.mockResolvedValue({ reviewPct: 98, reviewCount: 250000 });

    await runQueue();

    const g = row("Hades");
    expect(lookupIgdb).toHaveBeenCalledWith("Hades", null);
    expect(fetchStoreDetails).toHaveBeenCalledWith(1145360);
    expect(fetchReviewSummary).toHaveBeenCalledWith(1145360);
    expect(g.steam_link_appid).toBe(1145360);
    // steam_appid means "owned on Steam" and drives store matching — untouched.
    expect(g.steam_appid).toBeNull();
    expect(g.store).toBe("epic");
    expect(g.metacritic).toBe(93);
    expect(g.steam_review_pct).toBe(98);
    expect(g.cover_url).toContain("/apps/1145360/");
  });

  it("never takes a shelf disc's reviews from the PC version on Steam", async () => {
    useIgdb();
    seed([{ title: "Hades", store: "shelf" }]);
    getDb().exec("UPDATE games SET platform = 'wii', ownership = 'borrowable'");
    lookupIgdb.mockResolvedValue(HADES_IGDB);

    await runQueue();

    expect(fetchStoreDetails).not.toHaveBeenCalled();
    expect(fetchReviewSummary).not.toHaveBeenCalled();
    expect(row("Hades")).toMatchObject({ steam_link_appid: null, enrich_status: "done" });
    expect(row("Hades").cover_url ?? "").not.toContain("/apps/");
  });

  it("looks a shelf disc up on its own console, by its IGDB id when it has one", async () => {
    useIgdb();
    seed([{ title: "Resident Evil 4: Wii Edition", store: "shelf" }]);
    getDb().exec(
      "UPDATE games SET platform = 'wii', ownership = 'borrowable', shelf_source = 'igdb', igdb_id = 9726",
    );
    lookupIgdb.mockResolvedValue(null);

    await runQueue();

    expect(lookupIgdb).toHaveBeenCalledWith("Resident Evil 4: Wii Edition", null, {
      platform: "wii",
      igdbId: 9726,
    });
  });

  it("looks up an unrated disc you picked by hand by its exact IGDB id", async () => {
    useIgdb();
    const catalogue = classifyCatalogue([ratedWiiGame(123, "Example", null)]);
    const plan = planShelfFill(catalogue, 60, false);
    applyShelfFill(catalogue, 60, plan.fingerprint, ["wii:123"], false);
    lookupIgdb.mockResolvedValue({ ...HADES_IGDB, igdbId: 456 });

    await runQueue();

    expect(lookupIgdb).toHaveBeenCalledWith("Example", null, { platform: "wii", igdbId: 123 });
  });

  it("searches again for a pasted disc rather than trusting the id an old search gave it", async () => {
    useIgdb();
    seed([{ title: "Resident Evil 4", store: "shelf" }]);
    // Matched to the PC remake by a title search from before searches kept to the console.
    getDb().exec(
      "UPDATE games SET platform = 'gamecube', ownership = 'borrowable', shelf_source = 'pasted', igdb_id = 132181",
    );
    lookupIgdb.mockResolvedValue({ ...HADES_IGDB, igdbId: 974 });

    await runQueue();

    expect(lookupIgdb).toHaveBeenCalledWith("Resident Evil 4", null, {
      platform: "gamecube",
      igdbId: null,
    });
    expect(row("Resident Evil 4").igdb_id).toBe(974);
  });

  it("enriches your own games before borrowable shelf games", async () => {
    seed([{ title: "Wii Sports", store: "shelf" }, { title: "Hades" }]);
    getDb().exec(
      "UPDATE games SET platform = 'wii', ownership = 'borrowable' WHERE store = 'shelf'",
    );
    const order: string[] = [];
    lookupHltb.mockImplementation(async (title: string) => {
      order.push(title);
      return null;
    });

    await runQueue();

    expect(order).toEqual(["Hades", "Wii Sports"]);
  });

  it("uses the stored Steam link for an exact IGDB match on the next run", async () => {
    useIgdb();
    seed([{ title: "Hades", store: "epic" }]);
    getDb().prepare("UPDATE games SET steam_link_appid = 1145360").run();

    await runQueue();

    expect(lookupIgdb).toHaveBeenCalledWith("Hades", 1145360);
  });

  it("falls back to RAWG when IGDB has no match", async () => {
    useIgdb();
    settings.set("rawg_api_key", "key");
    seed([{ title: "Obscure Game" }]);
    lookupIgdb.mockResolvedValue(null);
    lookupRawg.mockResolvedValue({
      rawgId: 7,
      metacritic: 71,
      rating: 3.5,
      genres: ["Puzzle"],
      tags: ["Relaxing"],
      releaseDate: "2015-01-01",
      coverUrl: "https://example.com/obscure.jpg",
    });

    await runQueue();

    const g = row("Obscure Game");
    expect(lookupRawg).toHaveBeenCalledTimes(1);
    expect(g.enrich_status).toBe("done");
    expect(g.metacritic).toBe(71);
    expect(g.rawg_rating).toBe(3.5);
    expect(JSON.parse(g.genres)).toEqual(["Puzzle"]);
  });

  it("keeps a game pending when IGDB has no match and the RAWG backup errors", async () => {
    useIgdb();
    settings.set("rawg_api_key", "key");
    seed([{ title: "Obscure Game" }]);
    lookupIgdb.mockResolvedValue(null);
    lookupRawg.mockRejectedValue(new Error("RAWG API error 503"));

    await runQueue();

    // RAWG might well know this game; 'done' would mean never asking it again.
    expect(row("Obscure Game").enrich_status).toBe("pending");
  });

  it("keeps IGDB-unmatched games pending while RAWG's breaker is open", async () => {
    useIgdb();
    settings.set("rawg_api_key", "key");
    const titles = Array.from({ length: 8 }, (_, i) => `Obscure ${i}`);
    seed(titles.map((title) => ({ title })));
    lookupIgdb.mockResolvedValue(null);
    lookupRawg.mockRejectedValue(new Error("RAWG API error 503"));

    await runQueue();

    expect(getEnrichProgress().rawgUnavailable).toBe(true);
    // Including the games the breaker skipped without calling RAWG at all.
    for (const title of titles) expect(row(title).enrich_status).toBe("pending");
  });

  it("marks a game done when neither IGDB nor RAWG has heard of it", async () => {
    useIgdb();
    settings.set("rawg_api_key", "key");
    seed([{ title: "Some Itch Jam Game" }]);
    lookupIgdb.mockResolvedValue(null);
    lookupRawg.mockResolvedValue(null);

    await runQueue();

    expect(row("Some Itch Jam Game").enrich_status).toBe("done");
  });

  it("marks an IGDB-unmatched game done when no RAWG key is set", async () => {
    useIgdb();
    seed([{ title: "Some Itch Jam Game" }]);
    lookupIgdb.mockResolvedValue(null);

    await runQueue();

    expect(lookupRawg).not.toHaveBeenCalled();
    expect(row("Some Itch Jam Game").enrich_status).toBe("done");
  });

  it("keeps a game pending when IGDB errors, even if RAWG filled the gap", async () => {
    useIgdb();
    settings.set("rawg_api_key", "key");
    seed([{ title: "Hades", steam_appid: 1145360 }]);
    lookupIgdb.mockRejectedValue(new Error("IGDB API error 503"));
    lookupRawg.mockResolvedValue({
      rawgId: 7,
      metacritic: 93,
      rating: 4.5,
      genres: ["Action"],
      tags: [],
      releaseDate: null,
      coverUrl: null,
    });

    await runQueue();

    const g = row("Hades");
    // RAWG's data is kept in the meantime...
    expect(g.metacritic).toBe(93);
    // ...but the next run should still go back for IGDB's.
    expect(g.enrich_status).toBe("pending");
    expect(getEnrichProgress().lastError).toContain("IGDB API error 503");
  });

  it("stops calling IGDB once it has failed enough times in a row", async () => {
    useIgdb();
    const titles = Array.from({ length: 12 }, (_, i) => `Game ${i}`);
    seed(titles.map((title) => ({ title })));
    lookupIgdb.mockRejectedValue(new Error("IGDB login failed (Twitch 403)"));

    await runQueue();

    expect(getEnrichProgress().igdbUnavailable).toBe(true);
    expect(lookupIgdb.mock.calls.length).toBeLessThan(titles.length);
    for (const title of titles) expect(row(title).enrich_status).toBe("pending");
  });

  it("doesn't trade stored tags for Steam's broad ones while IGDB is down", async () => {
    useIgdb();
    seed([
      {
        title: "Hades",
        steam_appid: 1145360,
        genres: JSON.stringify(["RPG"]),
        tags: JSON.stringify(["roguelike"]),
      },
    ]);
    lookupIgdb.mockRejectedValue(new Error("IGDB API error 503"));
    fetchStoreDetails.mockResolvedValue({
      metacritic: null,
      genres: ["Action"],
      tags: ["Single-player"],
      releaseDate: null,
    });

    await runQueue();

    const g = row("Hades");
    expect(JSON.parse(g.genres)).toEqual(["Action", "RPG"]);
    expect(JSON.parse(g.tags)).toEqual(["Single-player", "roguelike"]);
  });
});

describe("pacing and concurrency", () => {
  it("overlaps work across the different sources", async () => {
    settings.set("rawg_api_key", "key");
    seed([
      { title: "A", steam_appid: 1 },
      { title: "B", steam_appid: 2 },
      { title: "C", steam_appid: 3 },
    ]);

    let inFlight = 0;
    let peak = 0;
    // Slower than a lane's own interval, which is the case that matters: a
    // sluggish source used to add its full latency to every game in turn.
    const track = async () => {
      peak = Math.max(peak, ++inFlight);
      await new Promise((r) => setTimeout(r, 1500));
      inFlight--;
    };
    lookupRawg.mockImplementation(async () => {
      await track();
      return null;
    });
    lookupHltb.mockImplementation(async () => {
      await track();
      return null;
    });
    fetchReviewSummary.mockImplementation(async () => {
      await track();
      return { reviewPct: null, reviewCount: null };
    });

    await runQueue();

    // Each host keeps its own pace, so the gain is one game's RAWG call
    // overlapping another's HLTB call rather than queueing behind it.
    expect(peak).toBeGreaterThan(1);
    expect(getEnrichProgress()).toMatchObject({ done: 3, failed: 0 });
  });

  it("still spaces out calls to any single host", async () => {
    settings.set("rawg_api_key", "key");
    seed([{ title: "A" }, { title: "B" }, { title: "C" }]);

    const calledAt: number[] = [];
    lookupRawg.mockImplementation(async () => {
      calledAt.push(Date.now());
      return null;
    });

    await runQueue();

    expect(calledAt).toHaveLength(3);
    // Concurrency must not turn into a burst against one API.
    for (let i = 1; i < calledAt.length; i++) {
      expect(calledAt[i] - calledAt[i - 1]).toBeGreaterThanOrEqual(1000);
    }
  });

  it("estimates the time left from the rate actually achieved", async () => {
    settings.set("rawg_api_key", "key");
    seed(Array.from({ length: 12 }, (_, i) => ({ title: `Game ${i}` })));

    startEnrichment();
    // Let part of the queue drain, then read the estimate mid-run.
    await vi.advanceTimersByTimeAsync(3000);
    const mid = getEnrichProgress();
    expect(mid.running).toBe(true);
    expect(mid.etaSeconds).toBeGreaterThan(0);

    await vi.runAllTimersAsync();
    // Nothing left to wait for once the queue drains.
    expect(getEnrichProgress().etaSeconds).toBeNull();
  });
});

describe("run history", () => {
  it("records the outcome of a completed run", async () => {
    settings.set("rawg_api_key", "key");
    seed([{ title: "Fine" }, { title: "Broken" }]);
    getDb().prepare("UPDATE games SET genres = '{oops' WHERE title = 'Broken'").run();

    expect(getLastRun()).toBeNull();
    await runQueue();

    expect(getLastRun()).toMatchObject({ total: 2, done: 1, failed: 1 });
    expect(getLastRun()?.finishedAt).toBeTruthy();
  });

  it("reports a run that never finished, and clears it once one does", async () => {
    settings.set("rawg_api_key", "key");
    seed([{ title: "A" }]);

    // A run that starts but whose process dies leaves the marker behind. Nothing
    // clears it, because the code that would have has already stopped running.
    startEnrichment();
    expect(getInterruptedRun()).toBeNull(); // still running, so not interrupted yet
    await vi.runAllTimersAsync();
    expect(getInterruptedRun()).toBeNull(); // drained cleanly

    getDb()
      .prepare("INSERT INTO sync_meta (key, value) VALUES ('enrich:running', ?)")
      .run(JSON.stringify({ startedAt: new Date().toISOString(), total: 40 }));
    expect(getInterruptedRun()).toMatchObject({ total: 40 });

    retryFailed();
    seed([{ title: "B" }]);
    await runQueue();
    expect(getInterruptedRun()).toBeNull();
  });
});

describe("requeueing", () => {
  it("retryFailed requeues only failures", () => {
    seed([
      { title: "Ok", enrich_status: "done" },
      { title: "Bad", enrich_status: "failed" },
    ]);
    expect(retryFailed()).toBe(1);
    expect(row("Bad").enrich_status).toBe("pending");
    expect(row("Ok").enrich_status).toBe("done");
  });

  it("refreshAll requeues everything already processed", () => {
    seed([
      { title: "Ok", enrich_status: "done" },
      { title: "Bad", enrich_status: "failed" },
      { title: "New", enrich_status: "pending" },
    ]);
    // "New" is already pending, so it isn't counted as a change.
    expect(refreshAll()).toBe(2);
    for (const title of ["Ok", "Bad", "New"]) {
      expect(row(title).enrich_status).toBe("pending");
    }
  });
});

describe("cancelling a run", () => {
  it("stops between games and leaves the rest pending for next time", async () => {
    settings.set("rawg_api_key", "key");
    seed(Array.from({ length: 12 }, (_, i) => ({ title: `Game ${i}` })));

    startEnrichment();
    await vi.advanceTimersByTimeAsync(3000);
    const before = getEnrichProgress().done;
    expect(cancelEnrichment()).toEqual({ cancelling: true });
    expect(getEnrichProgress()).toMatchObject({ running: true, cancelling: true });

    await vi.runAllTimersAsync();
    const after = getEnrichProgress();
    expect(after).toMatchObject({ running: false, cancelling: false });
    // Games already in flight finish; nothing new is started after the cancel.
    expect(after.done).toBeLessThanOrEqual(before + 3);
    expect(after.done).toBeLessThan(12);

    const pending = (
      getDb().prepare("SELECT COUNT(*) AS n FROM games WHERE enrich_status = 'pending'").get() as {
        n: number;
      }
    ).n;
    expect(pending).toBe(12 - after.done - after.failed);
    expect(getLastRun()).toMatchObject({ cancelled: true, done: after.done, total: 12 });
    // A cancel isn't a crash, so it isn't reported as an interrupted run.
    expect(getInterruptedRun()).toBeNull();
  });

  it("says nothing was cancelled when no run is going", () => {
    expect(cancelEnrichment()).toEqual({ cancelling: false });
  });

  it("starts the next run uncancelled", async () => {
    settings.set("rawg_api_key", "key");
    seed(Array.from({ length: 6 }, (_, i) => ({ title: `Game ${i}` })));
    startEnrichment();
    cancelEnrichment();
    await vi.runAllTimersAsync();

    await runQueue();
    expect(getEnrichProgress().cancelling).toBe(false);
    expect(getLastRun()?.cancelled).toBe(false);
    const pending = getDb()
      .prepare("SELECT COUNT(*) AS n FROM games WHERE enrich_status = 'pending'")
      .get() as { n: number };
    expect(pending.n).toBe(0);
  });
});

describe("retrying missing lengths on their own", () => {
  function setRow(title: string, sql: string) {
    getDb().prepare(`UPDATE games SET ${sql} WHERE title = ?`).run(title);
  }

  beforeEach(() => {
    useIgdb();
    settings.set("rawg_api_key", "key");
    seed([
      { title: "Done No Length", enrich_status: "done" },
      { title: "Done With Length", enrich_status: "done", hltb_main: 10 },
      { title: "Pending No Length", enrich_status: "pending" },
      { title: "Hidden No Length", enrich_status: "done" },
      { title: "Finished No Length", enrich_status: "done" },
    ]);
    setRow("Hidden No Length", "hidden = 1");
    setRow("Finished No Length", "status = 'finished'");
  });

  it("asks only HowLongToBeat, only about games still missing a length", async () => {
    lookupHltb.mockImplementation(async (title: string) =>
      title === "Done No Length" ? { main: 7, extra: 9, completionist: 12 } : null,
    );
    expect(startLengthsRetry()).toEqual({ started: true, total: 2 });
    await vi.runAllTimersAsync();

    expect(lookupHltb.mock.calls.map((c) => c[0]).sort()).toEqual([
      "Done No Length",
      "Pending No Length",
    ]);
    expect(lookupIgdb).not.toHaveBeenCalled();
    expect(lookupRawg).not.toHaveBeenCalled();
    expect(fetchStoreDetails).not.toHaveBeenCalled();

    expect(row("Done No Length")).toMatchObject({ hltb_main: 7, hltb_extra: 9 });
    // It doesn't touch enrichment status: a pending game still needs its ratings.
    expect(row("Done No Length").enrich_status).toBe("done");
    expect(row("Pending No Length").enrich_status).toBe("pending");

    expect(getLastRun()).toMatchObject({
      kind: "lengths",
      total: 2,
      done: 2,
      failed: 0,
      lengthsFound: 1,
    });
  });

  it("tries HowLongToBeat again even after the last run tripped its breaker", async () => {
    lookupHltb.mockRejectedValue(new Error("HLTB 429"));
    seed(Array.from({ length: 4 }, (_, i) => ({ title: `More ${i}` })));
    await runQueue();
    expect(getEnrichProgress().hltbUnavailable).toBe(true);

    lookupHltb.mockReset();
    lookupHltb.mockResolvedValue({ main: 5, extra: null, completionist: null });
    startLengthsRetry();
    await vi.runAllTimersAsync();
    expect(row("Done No Length").hltb_main).toBe(5);
  });

  it("counts lookups that error as failed and stops after three in a row", async () => {
    seed(Array.from({ length: 4 }, (_, i) => ({ title: `Extra ${i}`, enrich_status: "done" })));
    lookupHltb.mockRejectedValue(new Error("HLTB 429"));
    startLengthsRetry();
    await vi.runAllTimersAsync();

    expect(lookupHltb).toHaveBeenCalledTimes(3);
    expect(getLastRun()).toMatchObject({ kind: "lengths", total: 6, done: 0, failed: 6 });
    expect(getEnrichProgress().hltbError).toMatch(/429/);
  });

  it("won't start while another run is going, or when nothing is missing", async () => {
    startEnrichment();
    expect(startLengthsRetry()).toEqual({ started: false, total: 0 });
    await vi.runAllTimersAsync();

    getDb().prepare("UPDATE games SET hltb_main = 1").run();
    expect(startLengthsRetry()).toEqual({ started: false, total: 0 });
  });

  it("can be cancelled like a full run", async () => {
    seed(Array.from({ length: 10 }, (_, i) => ({ title: `Long ${i}`, enrich_status: "done" })));
    startLengthsRetry();
    cancelEnrichment();
    await vi.runAllTimersAsync();
    expect(getLastRun()).toMatchObject({ kind: "lengths", cancelled: true });
    expect(lookupHltb.mock.calls.length).toBeLessThan(12);
  });
});

describe("where each value came from", () => {
  const T1 = new Date("2026-09-01T12:00:00Z");
  const T2 = new Date("2026-12-01T12:00:00Z");
  const IGDB_BY_TITLE = {
    ...HADES_IGDB,
    match: { by: "title" as const, name: "Hades", similarity: 1 },
  };
  const sourcesOf = (title: string) => sourcesFor(row(title));
  const names = (title: string, field: keyof ReturnType<typeof sourcesOf>) =>
    sourcesOf(title)[field].sources.map((s) => s.source);

  it("names each source, when it answered and how it found the game", async () => {
    useIgdb();
    vi.setSystemTime(T1);
    seed([{ title: "Hades", steam_appid: 1145360 }]);
    lookupIgdb.mockResolvedValue(IGDB_BY_TITLE);
    lookupHltb.mockResolvedValue({
      main: 21,
      extra: 44,
      completionist: 96,
      match: { by: "title", name: "Hades", similarity: 1 },
    });
    fetchReviewSummary.mockResolvedValue({ reviewPct: 98, reviewCount: 250000 });
    fetchStoreDetails.mockResolvedValue({
      metacritic: 93,
      genres: ["Action"],
      tags: ["Single-player"],
      releaseDate: null,
    });

    await runQueue();

    const s = sourcesOf("Hades");
    expect(s.igdb_critic.sources).toEqual([
      {
        source: "igdb",
        answered_at: T1.toISOString(),
        matched_by: "title",
        matched_name: "Hades",
        match_similarity: 1,
      },
    ]);
    expect(s.hltb_main.sources[0]).toMatchObject({ source: "hltb", matched_by: "title" });
    expect(s.metacritic.sources[0]).toMatchObject({ source: "steam", matched_by: "steam_appid" });
    expect(s.steam_reviews.sources[0].source).toBe("steam");
    expect(s.release_date.sources[0].source).toBe("igdb");
    expect(s.cover.sources[0].source).toBe("steam");
    // Merged lists name every source with an entry in them.
    expect(names("Hades", "genres").sort()).toEqual(["igdb", "steam"]);
    expect(names("Hades", "tags").sort()).toEqual(["igdb", "steam"]);
    // Nothing multiplayer about Hades.
    expect(s.play_modes).toEqual({ has_value: false, sources: [] });
  });

  it("leaves IGDB's date alone when a later refresh fails to reach it", async () => {
    useIgdb();
    vi.setSystemTime(T1);
    seed([{ title: "Hades" }]);
    lookupIgdb.mockResolvedValue(IGDB_BY_TITLE);
    await runQueue();

    refreshAll();
    vi.setSystemTime(T2);
    lookupIgdb.mockRejectedValue(new Error("IGDB API error 500"));
    await runQueue();

    const g = row("Hades");
    expect(g.igdb_critic_rating).toBe(93);
    expect(JSON.parse(g.tags)).toEqual(["Single player", "roguelike"]);
    const s = sourcesFor(g);
    expect(s.igdb_critic.sources).toEqual([
      expect.objectContaining({ source: "igdb", answered_at: T1.toISOString() }),
    ]);
    expect(s.tags.sources).toEqual([
      expect.objectContaining({ source: "igdb", answered_at: T1.toISOString() }),
    ]);
    expect(s.release_date.sources[0].answered_at).toBe(T1.toISOString());
  });

  it("moves the date of a source that answered again", async () => {
    useIgdb();
    vi.setSystemTime(T1);
    seed([{ title: "Hades" }]);
    lookupIgdb.mockResolvedValue(IGDB_BY_TITLE);
    await runQueue();
    refreshAll();
    vi.setSystemTime(T2);
    await runQueue();
    expect(sourcesOf("Hades").igdb_critic.sources[0].answered_at).toBe(T2.toISOString());
  });

  it("keeps HowLongToBeat's old date when it has no match this time", async () => {
    useIgdb();
    vi.setSystemTime(T1);
    seed([{ title: "Hades" }]);
    lookupHltb.mockResolvedValue({ main: 21, extra: null, completionist: null });
    await runQueue();
    refreshAll();
    vi.setSystemTime(T2);
    lookupHltb.mockResolvedValue(null);
    await runQueue();
    expect(row("Hades").hltb_main).toBe(21);
    expect(sourcesOf("Hades").hltb_main.sources[0].answered_at).toBe(T1.toISOString());
  });

  it("dates each length and rating on its own when a source sends only some of them", async () => {
    useIgdb();
    vi.setSystemTime(T1);
    seed([{ title: "Hades" }]);
    lookupIgdb.mockResolvedValue(IGDB_BY_TITLE);
    lookupHltb.mockResolvedValue({ main: 21, extra: 44, completionist: 96 });
    await runQueue();

    refreshAll();
    vi.setSystemTime(T2);
    lookupIgdb.mockResolvedValue({ ...IGDB_BY_TITLE, userRating: null });
    lookupHltb.mockResolvedValue({ main: 22, extra: null, completionist: null });
    await runQueue();

    const s = sourcesOf("Hades");
    expect(s.hltb_main.sources[0].answered_at).toBe(T2.toISOString());
    // Kept from the first answer, so dated by it.
    expect(s.hltb_extra.sources[0].answered_at).toBe(T1.toISOString());
    expect(s.hltb_completionist.sources[0].answered_at).toBe(T1.toISOString());
    expect(s.igdb_critic.sources[0].answered_at).toBe(T2.toISOString());
    expect(s.igdb_user.sources[0].answered_at).toBe(T1.toISOString());
  });

  it("drops a source's credit when the tag cap pushes its last tag out", async () => {
    useIgdb();
    seed([{ title: "Hades", steam_appid: 1145360 }]);
    lookupIgdb.mockResolvedValue({ ...IGDB_BY_TITLE, tags: ["roguelike"] });
    await runQueue();
    expect(names("Hades", "tags")).toEqual(["igdb"]);

    // IGDB down: Steam's 30 tags go first and fill the cap.
    refreshAll();
    lookupIgdb.mockRejectedValue(new Error("IGDB API error 500"));
    fetchStoreDetails.mockResolvedValue({
      metacritic: null,
      genres: [],
      tags: Array.from({ length: 30 }, (_, i) => `Steam tag ${i}`),
      releaseDate: null,
    });
    await runQueue();

    expect(JSON.parse(row("Hades").tags)).not.toContain("roguelike");
    expect(names("Hades", "tags")).toEqual(["steam"]);
    // Its genres are still there, and still credited.
    expect(names("Hades", "genres")).toEqual(["igdb"]);
  });

  it("keeps older tags credited, with their own date, when they survive a partial refresh", async () => {
    useIgdb();
    vi.setSystemTime(T1);
    seed([{ title: "Hades", steam_appid: 1145360 }]);
    lookupIgdb.mockResolvedValue(IGDB_BY_TITLE);
    await runQueue();

    refreshAll();
    vi.setSystemTime(T2);
    lookupIgdb.mockRejectedValue(new Error("IGDB API error 500"));
    fetchStoreDetails.mockResolvedValue({
      metacritic: null,
      genres: [],
      tags: ["Online Co-op"],
      releaseDate: null,
    });
    await runQueue();

    const tags = sourcesOf("Hades").tags.sources;
    expect(tags.map((t) => [t.source, t.answered_at])).toEqual([
      ["steam", T2.toISOString()],
      ["igdb", T1.toISOString()],
    ]);
  });

  it("leaves a source's old tags with their old date when it now sends none", async () => {
    useIgdb();
    vi.setSystemTime(T1);
    seed([{ title: "Hades" }]);
    lookupIgdb.mockResolvedValue({ ...IGDB_BY_TITLE, tags: ["Co-op"] });
    await runQueue();

    refreshAll();
    vi.setSystemTime(T2);
    lookupIgdb.mockResolvedValue({
      ...IGDB_BY_TITLE,
      tags: [],
      match: { by: "title", name: "Hades II", similarity: 0.83 },
    });
    await runQueue();

    expect(JSON.parse(row("Hades").tags)).toEqual(["Co-op"]);
    expect(sourcesOf("Hades").tags.sources).toEqual([
      expect.objectContaining({
        source: "igdb",
        answered_at: T1.toISOString(),
        match_similarity: 1,
      }),
    ]);
    // Its rating did come from the new answer.
    expect(sourcesOf("Hades").igdb_critic.sources[0].answered_at).toBe(T2.toISOString());
  });

  it("keeps Steam's co-op tags when Steam is rate limited on a refresh", async () => {
    useIgdb();
    vi.setSystemTime(T1);
    seed([{ title: "Hades", steam_appid: 1145360 }]);
    lookupIgdb.mockResolvedValue(IGDB_BY_TITLE);
    fetchStoreDetails.mockResolvedValue({
      metacritic: null,
      genres: [],
      tags: ["Online Co-op"],
      releaseDate: null,
    });
    await runQueue();

    refreshAll();
    vi.setSystemTime(T2);
    fetchStoreDetails.mockRejectedValue(new Error("Steam store details 429"));
    await runQueue();

    const g = row("Hades");
    expect(JSON.parse(g.tags)).toContain("Online Co-op");
    // Steam doesn't hold the game pending.
    expect(g.enrich_status).toBe("done");
    expect(sourcesOf("Hades").play_modes.sources).toEqual([
      expect.objectContaining({ source: "steam", answered_at: T1.toISOString() }),
    ]);
  });

  it("merges into the tags stored now, not the copy the queue started with", async () => {
    useIgdb();
    seed([{ title: "Hades", tags: '["Roguelike"]' }]);
    // Another refresh lands while IGDB is being asked, and IGDB then fails,
    // so this run keeps what's stored rather than replacing it.
    lookupIgdb.mockImplementation(async () => {
      getDb()
        .prepare(`UPDATE games SET tags = '["Roguelike","Co-op"]' WHERE title = 'Hades'`)
        .run();
      throw new Error("IGDB API error 500");
    });
    await runQueue();
    expect(JSON.parse(row("Hades").tags)).toEqual(["Roguelike", "Co-op"]);
  });

  it("says source unknown for values stored before tracking began", () => {
    seed([
      {
        title: "Old",
        metacritic: 80,
        hltb_main: 12,
        genres: '["RPG"]',
        tags: '["Co-op"]',
        enrich_status: "done",
      },
    ]);
    const s = sourcesOf("Old");
    for (const field of ["metacritic", "hltb_main", "genres", "tags", "play_modes"] as const) {
      expect(s[field]).toEqual({
        has_value: true,
        sources: [expect.objectContaining({ source: "unknown", answered_at: null })],
      });
    }
    expect(s.release_date).toEqual({ has_value: false, sources: [] });
  });

  it("keeps the unknown label on old tags merged with a partial refresh, until a full one replaces them", async () => {
    useIgdb();
    seed([{ title: "Hades", steam_appid: 1145360, tags: '["Co-op"]', enrich_status: "done" }]);
    refreshAll();
    // IGDB down: Steam's tags are merged with the old ones.
    lookupIgdb.mockRejectedValue(new Error("IGDB API error 500"));
    fetchStoreDetails.mockResolvedValue({
      metacritic: null,
      genres: [],
      tags: ["Online Co-op"],
      releaseDate: null,
    });
    await runQueue();
    expect(JSON.parse(row("Hades").tags)).toEqual(["Online Co-op", "Co-op"]);
    expect(names("Hades", "tags").sort()).toEqual(["steam", "unknown"]);
    expect(names("Hades", "play_modes").sort()).toEqual(["steam", "unknown"]);

    // IGDB back: the fresh lists replace the stored ones, and their sources.
    lookupIgdb.mockResolvedValue(IGDB_BY_TITLE);
    await runQueue();
    expect(names("Hades", "tags").sort()).toEqual(["igdb", "steam"]);
    expect(names("Hades", "play_modes")).toEqual(["steam"]);
  });

  it("credits a cover only to the run that filled it", async () => {
    useIgdb();
    vi.setSystemTime(T1);
    seed([{ title: "Hades" }]);
    lookupIgdb.mockResolvedValue(IGDB_BY_TITLE);
    await runQueue();
    // IGDB linked the game to Steam, whose header art wins over IGDB's box art.
    expect(sourcesOf("Hades").cover.sources[0]).toMatchObject({
      source: "steam",
      matched_by: "igdb_link",
      answered_at: T1.toISOString(),
    });
    refreshAll();
    vi.setSystemTime(T2);
    await runQueue();
    expect(sourcesOf("Hades").cover.sources[0].answered_at).toBe(T1.toISOString());
  });

  it("records a length found by a lengths-only run", async () => {
    seed([{ title: "Hades", enrich_status: "done" }]);
    lookupHltb.mockResolvedValue({
      main: 21,
      extra: null,
      completionist: null,
      match: { by: "title", name: "Hades", similarity: 1 },
    });
    startLengthsRetry();
    await vi.runAllTimersAsync();
    expect(sourcesOf("Hades").hltb_main.sources[0]).toMatchObject({
      source: "hltb",
      matched_by: "title",
    });
  });
});

describe("refreshing one game", () => {
  async function refresh(id: number) {
    const pending = refreshGame(id);
    await vi.runAllTimersAsync();
    return pending;
  }

  it("asks every source again and says which answered and which failed", async () => {
    useIgdb();
    seed([{ title: "Hades", enrich_status: "done" }]);
    lookupIgdb.mockRejectedValue(new Error("IGDB API error 429"));
    lookupHltb.mockResolvedValue({ main: 21, extra: null, completionist: null });

    const outcome = await refresh(row("Hades").id);

    expect(outcome).toEqual({
      finished: false,
      answered: ["hltb"],
      failed: [{ source: "igdb", message: "IGDB API error 429" }],
    });
    expect(row("Hades").hltb_main).toBe(21);
  });

  it("asks a source again even after a run's breaker gave up on it", async () => {
    useIgdb();
    seed([
      { title: "A" },
      { title: "B" },
      { title: "C" },
      { title: "Hades", enrich_status: "done" },
    ]);
    lookupIgdb.mockRejectedValue(new Error("IGDB API error 500"));
    await runQueue();
    expect(getEnrichProgress().igdbUnavailable).toBe(true);

    lookupIgdb.mockResolvedValue(HADES_IGDB);
    const outcome = await refresh(row("Hades").id);
    expect(outcome?.answered).toContain("igdb");
    expect(row("Hades").igdb_critic_rating).toBe(93);
  });

  it("returns null for a game that doesn't exist", async () => {
    expect(await refresh(999)).toBeNull();
  });

  it("reports a Steam rate limit, rather than Steam having nothing", async () => {
    seed([{ title: "Hades", steam_appid: 1145360, enrich_status: "done" }]);
    fetchStoreDetails.mockRejectedValue(new Error("Steam store details 429"));
    const outcome = await refresh(row("Hades").id);
    expect(outcome?.failed).toContainEqual({ source: "steam", message: "Steam store details 429" });
  });

  it("won't refresh a game twice at once, or start a run meanwhile", async () => {
    seed([{ title: "Hades", enrich_status: "done" }, { title: "Celeste" }]);
    const id = row("Hades").id;
    const first = refreshGame(id);

    await expect(refreshGame(id)).rejects.toThrow(/already being refreshed/);
    expect(startEnrichment()).toEqual({ started: false, busy: true });
    expect(startLengthsRetry()).toMatchObject({ started: false, busy: true });

    await vi.runAllTimersAsync();
    await first;
    // Free again once it's answered.
    expect(startEnrichment()).toEqual({ started: true });
    await vi.runAllTimersAsync();
  });

  it("is refused while a run is going", async () => {
    seed([{ title: "Hades" }]);
    startEnrichment();
    await expect(refreshGame(row("Hades").id)).rejects.toThrow(/a run is going/);
    await vi.runAllTimersAsync();
  });
});
