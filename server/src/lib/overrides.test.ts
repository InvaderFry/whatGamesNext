import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import Database from "better-sqlite3";
import { setDbForTests, getDb, type GameRow } from "../db.js";
import { useTempDataDir } from "../test-data-dir.js";

// Restores write recovery files; keep them out of the real data/.
useTempDataDir();

// The same source mocks as lib/enrich.test.ts: the point here is what a
// refresh does to a correction, not how the sources are asked.
const settings = new Map<string, string>();
vi.mock("./settings.js", () => ({
  getSetting: (key: string) => settings.get(key) ?? "",
}));
vi.mock("../sources/igdb.js", async (importOriginal) => ({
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
const { refreshAll, startEnrichment, refreshGame } = await import("./enrich.js");
const { listGames } = await import("./library.js");
const { exportLibrary } = await import("./libraryExport.js");
const { exportBackup, importBackup, parseBackup, readRecoveryFile, toCsv } =
  await import("./backup.js");
const { fitsMood, EMPTY_FAMILIARITY } = await import("./mood.js");
const { OverrideError, parseOverride, setOverrides, gamePlayModes, effective } =
  await import("./overrides.js");

function seed(title: string, over: Partial<GameRow> = {}) {
  getDb()
    .prepare(
      `INSERT INTO games (title, normalized_title, store, enrich_status, genres, tags, hltb_main,
         release_date)
       VALUES (@title, @norm, 'steam', @status, @genres, @tags, @hltb_main, @release_date)`,
    )
    .run({
      title,
      norm: title.toLowerCase(),
      status: over.enrich_status ?? "done",
      genres: over.genres ?? "[]",
      tags: over.tags ?? "[]",
      hltb_main: over.hltb_main ?? null,
      release_date: over.release_date ?? null,
    });
}

const row = (title: string) =>
  getDb().prepare("SELECT * FROM games WHERE title = ?").get(title) as GameRow;
const id = (title: string) => row(title).id;
/** The game as everything downstream reads it. */
const listed = (title: string) =>
  listGames({ includeHidden: true }).find((g) => g.title === title)!;

async function enrichEverything() {
  refreshAll();
  startEnrichment();
  await vi.runAllTimersAsync();
}

const HADES_IGDB = {
  igdbId: 113112,
  criticRating: 93,
  userRating: 91,
  genres: ["RPG", "Indie"],
  tags: ["Single player", "roguelike"],
  releaseDate: "2020-09-17",
  coverUrl: null,
  steamAppid: 1145360,
};

beforeEach(() => {
  vi.useFakeTimers();
  setDbForTests(new Database(":memory:"));
  settings.clear();
  settings.set("igdb_client_id", "id");
  settings.set("igdb_client_secret", "secret");
  lookupIgdb.mockReset();
  lookupRawg.mockReset();
  lookupHltb.mockReset();
  fetchReviewSummary.mockReset();
  fetchStoreDetails.mockReset();
  lookupIgdb.mockResolvedValue(HADES_IGDB);
  lookupRawg.mockResolvedValue(null);
  lookupHltb.mockResolvedValue(null);
  fetchReviewSummary.mockResolvedValue({ reviewPct: null, reviewCount: null });
  fetchStoreDetails.mockResolvedValue(null);
});

afterEach(() => {
  vi.useRealTimers();
});

describe("checking a correction", () => {
  it("rounds lengths to a tenth of an hour and refuses ones no game has", () => {
    expect(parseOverride("hltb_main", 12.345)).toBe(12.3);
    // 0.04 would round to 0, which a restore refuses: refused here instead.
    for (const bad of [0, 0.04, -2, 1001, Number.NaN, "12"]) {
      expect(() => parseOverride("hltb_main", bad)).toThrow(OverrideError);
    }
    expect(parseOverride("hltb_main", 0.05)).toBe(0.1);
  });

  it("takes a real calendar date only", () => {
    expect(parseOverride("release_date", "2020-09-17")).toBe("2020-09-17");
    for (const bad of ["2024-02-30", "17/09/2020", "2020", "1900-01-01"]) {
      expect(() => parseOverride("release_date", bad)).toThrow(OverrideError);
    }
  });

  it("tidies a list: trimmed, one of each however it's capitalised, the first spelling kept", () => {
    expect(parseOverride("tags", [" Co-op ", "co-op", "", "Roguelike  deckbuilder"])).toBe(
      JSON.stringify(["Co-op", "Roguelike deckbuilder"]),
    );
    expect(parseOverride("tags", [])).toBe("[]");
    expect(() => parseOverride("tags", "Co-op")).toThrow(OverrideError);
    expect(() =>
      parseOverride(
        "tags",
        Array.from({ length: 31 }, (_, i) => `t${i}`),
      ),
    ).toThrow(/at most 30/);
  });

  it("takes only play modes the co-op filters recognise", () => {
    expect(parseOverride("play_modes", ["Online Co-op", "MMO"])).toBe(
      JSON.stringify(["Online Co-op", "MMO"]),
    );
    expect(() => parseOverride("play_modes", ["Roguelike"])).toThrow(/isn't a play mode/);
  });

  it("writes nothing when one field in a request is bad", () => {
    seed("Hades");
    expect(() => setOverrides(id("Hades"), { hltb_main: 20, tags: "Co-op" })).toThrow(
      OverrideError,
    );
    expect(row("Hades").hltb_main_override).toBeNull();
  });

  it("refuses a field it can't correct", () => {
    seed("Hades");
    expect(() => setOverrides(id("Hades"), { metacritic: 90 })).toThrow(/can't correct metacritic/);
  });
});

describe("a correction in use", () => {
  it("replaces the provider value everywhere a game is read, and leaves it underneath", () => {
    seed("Hades", { hltb_main: 21, tags: JSON.stringify(["Action"]) });
    setOverrides(id("Hades"), { hltb_main: 30, tags: ["Action", "Online Co-op"] });

    expect(row("Hades")).toMatchObject({ hltb_main: 21, tags: '["Action"]' });
    expect(listed("Hades")).toMatchObject({
      hltb_main: 30,
      tags: JSON.stringify(["Action", "Online Co-op"]),
    });
    // The Library's own filters read the corrected values in SQL.
    expect(listGames({ minLength: 25 }).map((g) => g.title)).toEqual(["Hades"]);
    expect(listGames({ tag: "online co-op" }).map((g) => g.title)).toEqual(["Hades"]);
    expect(listGames({ maxLength: 25 })).toEqual([]);
  });

  it("works difficulty out again from corrected tags, and back when cleared", () => {
    seed("Celeste", { genres: '["Platformer"]', tags: "[]" });
    setOverrides(id("Celeste"), { tags: [] });
    const before = row("Celeste").difficulty;
    setOverrides(id("Celeste"), { tags: ["Difficult", "Precision"] });
    expect(row("Celeste").difficulty).toBeGreaterThan(before!);
    setOverrides(id("Celeste"), { tags: null });
    expect(row("Celeste").difficulty).toBe(before);
  });
});

describe("the co-op filters", () => {
  it("pick up a corrected tag, in the export a friend compares and in the Friends mood", () => {
    seed("Hades", { tags: JSON.stringify(["Action"]) });
    const ctx = { rating: null, familiarity: EMPTY_FAMILIARITY };
    expect(fitsMood(listed("Hades"), "friends", ctx)).toBe(false);

    setOverrides(id("Hades"), { tags: ["Action", "Online Co-op"] });

    expect(exportLibrary().games[0].play_modes).toEqual(["Online Co-op"]);
    expect(fitsMood(listed("Hades"), "friends", ctx)).toBe(true);
  });

  it("count a game whose only multiplayer information is a play-mode correction", () => {
    seed("Bare");
    setOverrides(id("Bare"), { play_modes: ["Online Co-op"] });
    const ctx = { rating: null, familiarity: EMPTY_FAMILIARITY };
    expect(fitsMood(listed("Bare"), "friends", ctx)).toBe(true);
  });

  it("let a play-mode correction overrule the tags either way", () => {
    seed("Hades", { tags: JSON.stringify(["Action", "Co-op"]) });
    setOverrides(id("Hades"), { play_modes: [] });
    expect(gamePlayModes(row("Hades"))).toEqual([]);
    expect(exportLibrary().games[0].play_modes).toEqual([]);

    setOverrides(id("Hades"), { play_modes: ["Local Co-op"] });
    expect(exportLibrary().games[0].play_modes).toEqual(["Local Co-op"]);
  });
});

describe("enrichment and corrections", () => {
  it("keeps a corrected tag through a full re-enrichment, refreshing the tags underneath", async () => {
    seed("Hades", { tags: JSON.stringify(["Action"]) });
    setOverrides(id("Hades"), { tags: ["Action", "Online Co-op"] });

    await enrichEverything();

    const after = row("Hades");
    expect(after.enrich_status).toBe("done");
    expect(JSON.parse(after.tags_override!)).toEqual(["Action", "Online Co-op"]);
    // The provider tags moved on: IGDB's are merged in underneath.
    expect(JSON.parse(after.tags)).toEqual(expect.arrayContaining(["roguelike"]));
    expect(JSON.parse(effective(after).tags)).toEqual(["Action", "Online Co-op"]);
    expect(exportLibrary().games[0].play_modes).toEqual(["Online Co-op"]);
  });

  it("shows the refreshed provider value once a correction is cleared, not the old one", async () => {
    seed("Hades", { hltb_main: 10, release_date: "2018-12-06" });
    setOverrides(id("Hades"), { hltb_main: 30, release_date: "2020-09-17" });
    lookupHltb.mockResolvedValue({ main: 24, extra: null, completionist: null });

    const pending = refreshGame(id("Hades"));
    await vi.runAllTimersAsync();
    await pending;
    expect(listed("Hades").hltb_main).toBe(30);

    setOverrides(id("Hades"), { hltb_main: null });
    expect(listed("Hades").hltb_main).toBe(24);
    // The date correction is untouched by clearing the length.
    expect(listed("Hades").release_date).toBe("2020-09-17");
  });

  it("works difficulty out from the corrected lists, not the fetched ones", async () => {
    seed("Hades");
    setOverrides(id("Hades"), { tags: ["Relaxing", "Cozy"] });
    const corrected = row("Hades").difficulty;
    await enrichEverything();
    // IGDB's "roguelike" would push it up; your tags say otherwise.
    expect(row("Hades").difficulty).toBe(corrected);
  });
});

describe("corrections in backups", () => {
  function correctHades() {
    seed("Hades", { genres: '["RPG"]', tags: '["Action"]' });
    setOverrides(id("Hades"), {
      hltb_main: 30.5,
      hltb_completionist: 95,
      release_date: "2020-09-17",
      genres: ["Roguelike"],
      tags: ["Difficult", "Online Co-op"],
      play_modes: ["Online Co-op"],
    });
  }

  it("backs up a game that has nothing but a correction", () => {
    correctHades();
    seed("Celeste");
    expect(exportBackup().games.map((g) => g.title)).toEqual(["Hades"]);
  });

  it.each(["json", "csv"])(
    "restores the shortest length the panel accepts from a %s backup",
    (format) => {
      seed("Tiny");
      setOverrides(id("Tiny"), { hltb_main: 0.05 });
      const backup = exportBackup();
      const text = format === "json" ? JSON.stringify(backup) : toCsv(backup);
      setDbForTests(new Database(":memory:"));
      seed("Tiny");
      importBackup(parseBackup(text));
      expect(row("Tiny").hltb_main_override).toBe(0.1);
    },
  );

  it.each(["json", "csv"])("restores every correction from a %s backup", (format) => {
    correctHades();
    const backup = exportBackup();
    const text = format === "json" ? JSON.stringify(backup) : toCsv(backup);
    // A fresh library: the same game, synced again, with nothing corrected.
    setDbForTests(new Database(":memory:"));
    seed("Hades", { genres: '["RPG"]', tags: '["Action"]' });
    const uncorrectedDifficulty = row("Hades").difficulty;

    importBackup(parseBackup(text));

    const g = row("Hades");
    expect(g).toMatchObject({
      hltb_main_override: 30.5,
      hltb_extra_override: null,
      hltb_completionist_override: 95,
      release_date_override: "2020-09-17",
      genres_override: '["Roguelike"]',
      tags_override: '["Difficult","Online Co-op"]',
      play_modes_override: '["Online Co-op"]',
    });
    // Worked out again from the restored tags: "Difficult" makes it hard.
    expect(uncorrectedDifficulty).toBeNull();
    expect(g.difficulty).toBeGreaterThan(3);
    expect(exportLibrary().games[0].play_modes).toEqual(["Online Co-op"]);
    // Restoring the same file again finds nothing to change.
    expect(importBackup(parseBackup(text)).restored).toBe(0);
  });

  it("accepts a hand-written JSON list, and refuses a bad correction by name", () => {
    seed("Hades");
    const file = (tags: unknown) =>
      JSON.stringify({
        kind: "whatgamesnext-backup",
        version: 9,
        games: [{ title: "Hades", normalized_title: "hades", store: "steam", tags_override: tags }],
      });
    importBackup(parseBackup(file(["Co-op", " co-op "])));
    expect(row("Hades").tags_override).toBe('["Co-op"]');
    expect(() => parseBackup(file("not json"))).toThrow(/Hades: tags_override isn't a JSON list/);
    expect(() =>
      parseBackup(
        JSON.stringify({
          kind: "whatgamesnext-backup",
          version: 9,
          games: [{ title: "Hades", hltb_main_override: -3 }],
        }),
      ),
    ).toThrow(/Hades: hltb_main_override/);
  });

  it("puts the provider value back on undo", () => {
    correctHades();
    const text = JSON.stringify(exportBackup());
    setDbForTests(new Database(":memory:"));
    seed("Hades", { hltb_main: 21 });

    const { recoveryFile } = importBackup(parseBackup(text));
    expect(listed("Hades").hltb_main).toBe(30.5);
    importBackup(readRecoveryFile(recoveryFile!));
    expect(row("Hades").hltb_main_override).toBeNull();
    expect(listed("Hades").hltb_main).toBe(21);
  });
});
