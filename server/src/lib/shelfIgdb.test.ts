import { beforeEach, describe, expect, it } from "vitest";
import Database from "better-sqlite3";
import { getDb, setDbForTests, type GameRow } from "../db.js";
import {
  applyShelfFill,
  classifyCatalogue,
  planShelfFill,
  StaleShelfPlanError,
} from "./shelfIgdb.js";
import { borrowGame, importShelfTitles, removeFromShelf, returnGame } from "./shelf.js";
import {
  CANCELLED,
  CAPTAIN_RAINBOW,
  CATALOGUE,
  day,
  CATEGORY_ONLY_PORT,
  FATAL_FRAME_II_WII,
  METROID_BUNDLE,
  NO_RELEASE_DATES,
  RE4,
  RE4_WII_EDITION,
  ratedWiiGame,
  ROCK_BAND_DLC,
  SUPER_MARIO_64,
  SUPER_MARIO_GALAXY,
  TWILIGHT_PRINCESS,
  UNRATED_WII_GAME,
  WORLD_OF_GOO,
  WORLDWIDE_ONLY,
} from "./fixtures/igdbConsoleCatalogue.js";

beforeEach(() => {
  setDbForTests(new Database(":memory:"));
});

const accepted = (games = CATALOGUE) =>
  classifyCatalogue(games).accepted.map((c) => `${c.title} (${c.platform})`);

const verdict = (game: (typeof CATALOGUE)[number]) => {
  const c = classifyCatalogue([game]);
  if (c.accepted.length) return "accepted";
  if (c.review.length) return `review: ${c.review[0].reason}`;
  return `rejected: ${c.rejected[0].reason}`;
};

const shelfRow = (title: string, platform = "wii") =>
  getDb()
    .prepare("SELECT * FROM games WHERE title = ? AND platform = ? AND store = 'shelf'")
    .get(title, platform) as GameRow | undefined;

/** Fill the shelf from `games` at `minRating`, previewing first as the UI does. */
function fill(games = CATALOGUE, minRating = 60, keepConsole: string[] = []) {
  const catalogue = classifyCatalogue(games);
  const plan = planShelfFill(catalogue, minRating);
  return { plan, result: applyShelfFill(catalogue, minRating, plan.fingerprint, keepConsole) };
}

describe("which IGDB entries count as shelf discs", () => {
  it("accepts retail games released in North America on that console", () => {
    expect(verdict(SUPER_MARIO_GALAXY)).toBe("accepted");
    expect(verdict(RE4)).toBe("accepted");
  });

  it("accepts a retail port, which many good Wii discs are", () => {
    expect(verdict(RE4_WII_EDITION)).toBe("accepted");
  });

  it("reads a port from the older category field when there's no game_type", () => {
    expect(verdict(CATEGORY_ONLY_PORT)).toBe("accepted");
  });

  it("rejects DLC and bundles", () => {
    expect(verdict(ROCK_BAND_DLC)).toMatch(/^rejected: not a game of its own \(dlc\)/);
    expect(verdict(METROID_BUNDLE)).toMatch(/^rejected: not a game of its own \(bundle\)/);
  });

  it("rejects WiiWare, which only a keyword marks", () => {
    expect(verdict(WORLD_OF_GOO)).toBe("rejected: WiiWare (a download, not a disc)");
  });

  it("rejects a Virtual Console release filed on the original game's entry", () => {
    expect(verdict(SUPER_MARIO_64)).toBe("rejected: Virtual Console (a download, not a disc)");
  });

  it("rejects a game only released in Japan", () => {
    expect(verdict(CAPTAIN_RAINBOW)).toBe("rejected: no North American release on this console");
  });

  it("doesn't count a North American release on another console", () => {
    expect(verdict(FATAL_FRAME_II_WII)).toBe("rejected: no North American release on this console");
  });

  it("rejects a cancelled game", () => {
    expect(verdict(CANCELLED)).toBe("rejected: never released");
  });

  it("accepts an unrated game", () => {
    expect(verdict(UNRATED_WII_GAME)).toBe("accepted");
  });

  // The first run with real keys (8b.1): 900-odd entries, nearly all of them
  // real North American discs (Madden, Spider-Man 2, Rock Band 3), had only a
  // worldwide release date, so Needs review held half the catalogue.
  it("accepts a game IGDB dates worldwide only, within the console's retail years", () => {
    expect(verdict(WORLDWIDE_ONLY)).toBe("accepted");
    const [pinball] = classifyCatalogue([WORLDWIDE_ONLY]).accepted;
    expect(pinball).toMatchObject({ releaseDate: "2008-10-21", worldwideOnly: true });
    const gamecube = {
      ...WORLDWIDE_ONLY,
      platforms: [21],
      release_dates: [{ platform: 21, region: 8, date: day("2003-08-12") }],
    };
    expect(verdict(gamecube)).toBe("accepted");
  });

  it("rejects a worldwide-only release dated after the console's retail years, which is homebrew", () => {
    const homebrew = (platform: number, date: string) => ({
      ...WORLDWIDE_ONLY,
      platforms: [platform],
      release_dates: [{ platform, region: 8, date: day(date) }],
    });
    expect(verdict(homebrew(21, "2019-10-24"))).toMatch(/^rejected: .*homebrew/);
    expect(verdict(homebrew(5, "2023-05-01"))).toMatch(/^rejected: .*homebrew/);
  });

  it("still names a disc with a North American date as not worldwide-only", () => {
    const [galaxy] = classifyCatalogue([SUPER_MARIO_GALAXY]).accepted;
    expect(galaxy.worldwideOnly).toBe(false);
  });

  it("sends a game IGDB can't place to Needs review instead of guessing", () => {
    expect(verdict({ ...WORLDWIDE_ONLY, release_dates: [{ platform: 5, region: 8 }] })).toMatch(
      /^review: .*worldwide release with no date/,
    );
    expect(verdict(NO_RELEASE_DATES)).toMatch(/^review: .*no release date/);
    expect(verdict({ ...SUPER_MARIO_GALAXY, game_type: undefined })).toMatch(
      /^review: .*what kind of release/,
    );
  });

  it("judges each console separately and uses the North American title", () => {
    expect(accepted([TWILIGHT_PRINCESS, RE4_WII_EDITION, RE4])).toEqual([
      "The Legend of Zelda: Twilight Princess (wii)",
      "The Legend of Zelda: Twilight Princess (gamecube)",
      "Resident Evil 4: Wii Edition (wii)",
      "Resident Evil 4 (gamecube)",
    ]);
  });

  it("rates on the critic score, falling back to the player score", () => {
    const [galaxy] = classifyCatalogue([SUPER_MARIO_GALAXY]).accepted;
    expect(galaxy).toMatchObject({ rating: 97, criticRating: 97, userRating: 93 });
    const [rainbow] = classifyCatalogue([
      { ...CAPTAIN_RAINBOW, release_dates: [{ platform: 5, region: 2 }] },
    ]).accepted;
    expect(rainbow.rating).toBe(75);
  });
});

describe("the rating cutoff", () => {
  const games = [
    ratedWiiGame(1, "Fifty Nine", 59),
    ratedWiiGame(2, "Sixty", 60),
    ratedWiiGame(3, "Sixty One", 61),
    ratedWiiGame(4, "No Rating", null),
  ];

  it("keeps 60 and above at three stars, and every unrated game", () => {
    const plan = planShelfFill(classifyCatalogue(games), 60);
    expect(plan.add.map((g) => g.title)).toEqual(["Sixty", "Sixty One", "No Rating"]);
    expect(plan.unrated).toBe(1);
    expect(plan.worldwideOnly).toBe(0);
    expect(plan.belowCutoff).toBe(1);
  });

  it("refuses a cutoff that isn't a half star", () => {
    expect(() => planShelfFill(classifyCatalogue(games), 65)).toThrow(/steps of 10/);
  });
});

describe("leaving unrated games out", () => {
  const games = [ratedWiiGame(1, "Rated", 80), ratedWiiGame(2, "Never Rated", null)];

  it("doesn't add them, and lists them so a good one can be ticked in", () => {
    const plan = planShelfFill(classifyCatalogue(games), 60, false);
    expect(plan.add.map((g) => g.title)).toEqual(["Rated"]);
    expect(plan).toMatchObject({ includeUnrated: false, unrated: 0, belowCutoff: 0 });
    expect(plan.unratedLeftOut).toEqual([
      { igdbId: 2, platform: "wii", title: "Never Rated", rating: null, key: "wii:2" },
    ]);
  });

  it("adds a ticked one as your own pick, which a refresh keeps", () => {
    const catalogue = classifyCatalogue(games);
    const plan = planShelfFill(catalogue, 60, false);
    const result = applyShelfFill(catalogue, 60, plan.fingerprint, ["wii:2"], false);
    expect(result).toMatchObject({ added: 2, keptUnrated: 1 });
    // Still IGDB's row with its exact id, so enrichment trusts the id.
    expect(shelfRow("Never Rated")).toMatchObject({
      shelf_source: "igdb",
      igdb_id: 2,
      shelf_kept: 1,
    });

    const again = planShelfFill(catalogue, 60, false);
    expect(again).toMatchObject({ add: [], remove: [], alreadyOnShelf: 1 });
    expect(again.keptDespiteCutoff.map((g) => g.title)).toEqual(["Never Rated"]);
  });

  it("takes off unrated games Fill added once you turn them off, unless they're yours", () => {
    const catalogue = classifyCatalogue([...games, ratedWiiGame(3, "Borrowed Unrated", null)]);
    applyShelfFill(catalogue, 60, planShelfFill(catalogue, 60).fingerprint);
    borrowGame(shelfRow("Borrowed Unrated")!.id);

    const off = planShelfFill(catalogue, 60, false);
    expect(off.remove.map((g) => g.title)).toEqual(["Never Rated"]);
    expect(off.keptDespiteCutoff.map((g) => g.title)).toEqual(["Borrowed Unrated"]);
    expect(off.unratedLeftOut).toEqual([]);
    applyShelfFill(catalogue, 60, off.fingerprint, [], false);
    expect(shelfRow("Never Rated")).toBeUndefined();
  });

  it("keeps two editions that spell the same apart when you pick one", () => {
    for (const order of [
      [ratedWiiGame(1, "Example", null), ratedWiiGame(2, "Example: Deluxe Edition", null)],
      [ratedWiiGame(2, "Example: Deluxe Edition", null), ratedWiiGame(1, "Example", null)],
    ]) {
      setDbForTests(new Database(":memory:"));
      const catalogue = classifyCatalogue(order);
      // Both spell "example" once normalised, which is what could merge them.
      const plan = planShelfFill(catalogue, 60, false);
      applyShelfFill(catalogue, 60, plan.fingerprint, ["wii:2"], false);

      const off = planShelfFill(catalogue, 60, false);
      expect(off.unratedLeftOut.map((g) => g.key)).toEqual(["wii:1"]);
      const on = planShelfFill(catalogue, 60, true);
      expect(on.add.map((g) => g.igdbId)).toEqual([1]);
    }
  });

  it("refuses an Apply whose switch doesn't match the preview", () => {
    const catalogue = classifyCatalogue(games);
    const on = planShelfFill(catalogue, 60, true);
    expect(() => applyShelfFill(catalogue, 60, on.fingerprint, [], false)).toThrow(
      StaleShelfPlanError,
    );
  });
});

describe("filling the shelf", () => {
  it("adds borrowable IGDB games with their id, ratings and North American release", () => {
    const { result } = fill();
    expect(result.added).toBe(8);
    expect(shelfRow("Resident Evil 4: Wii Edition")).toMatchObject({
      ownership: "borrowable",
      shelf_source: "igdb",
      igdb_id: 9726,
      igdb_critic_rating: 91,
      release_date: "2007-06-19",
      status: "unplayed",
    });
    expect(shelfRow("Resident Evil 4", "gamecube")).toBeDefined();
  });

  it("changes nothing when run again with the same settings", () => {
    fill();
    const again = planShelfFill(classifyCatalogue(CATALOGUE), 60);
    expect(again).toMatchObject({ add: [], remove: [], alreadyOnShelf: 8 });
  });

  it("lists Needs review games without importing them", () => {
    const { plan } = fill();
    expect(plan.needsReview.map((g) => g.title)).toEqual(["Cubivore: Survival of the Fittest"]);
    expect(shelfRow("Cubivore: Survival of the Fittest", "gamecube")).toBeUndefined();
  });

  it("matches a pasted game by title rather than adding it twice", () => {
    importShelfTitles("Super Mario Galaxy", "wii");
    const plan = planShelfFill(classifyCatalogue([SUPER_MARIO_GALAXY]), 60);
    expect(plan).toMatchObject({ add: [], alreadyOnShelf: 1 });
  });

  it("doesn't bring back a game taken off the shelf", () => {
    fill([SUPER_MARIO_GALAXY]);
    removeFromShelf(shelfRow("Super Mario Galaxy")!.id);
    const plan = planShelfFill(classifyCatalogue([SUPER_MARIO_GALAXY]), 60);
    expect(plan.add).toEqual([]);
    expect(plan.previouslyRemoved.map((g) => g.title)).toEqual(["Super Mario Galaxy"]);
  });

  it("skips a game owned on PC unless the console version is kept", () => {
    getDb()
      .prepare(
        "INSERT INTO games (title, normalized_title, store) VALUES ('Resident Evil 4', 'resident evil 4', 'steam')",
      )
      .run();
    const catalogue = classifyCatalogue([RE4]);
    const plan = planShelfFill(catalogue, 60);
    expect(plan.add).toEqual([]);
    expect(plan.ownedOnPc).toEqual([
      expect.objectContaining({ title: "Resident Evil 4", key: "gamecube:974" }),
    ]);
    applyShelfFill(catalogue, 60, plan.fingerprint, ["gamecube:974"]);
    expect(shelfRow("Resident Evil 4", "gamecube")).toBeDefined();
  });
});

describe("raising the cutoff", () => {
  const games = [
    ratedWiiGame(1, "Untouched", 65),
    ratedWiiGame(2, "Started", 65),
    ratedWiiGame(3, "Once Borrowed", 65),
    ratedWiiGame(4, "Shortlisted", 65),
    ratedWiiGame(5, "Noted", 65),
    ratedWiiGame(6, "Great", 90),
  ];

  beforeEach(() => {
    fill(games, 60);
    const db = getDb();
    const id = (t: string) => shelfRow(t)!.id;
    db.prepare("UPDATE games SET status = 'playing' WHERE id = ?").run(id("Started"));
    borrowGame(id("Once Borrowed"));
    returnGame(id("Once Borrowed"));
    db.prepare("UPDATE games SET queue_position = 1 WHERE id = ?").run(id("Shortlisted"));
    db.prepare("UPDATE games SET notes = 'ask about the manual' WHERE id = ?").run(id("Noted"));
  });

  it("removes only unprotected IGDB games and keeps the rest", () => {
    const { plan, result } = fill(games, 70);
    expect(plan.remove.map((g) => g.title)).toEqual(["Untouched"]);
    expect(plan.keptDespiteCutoff.map((g) => g.title).sort()).toEqual([
      "Noted",
      "Once Borrowed",
      "Shortlisted",
      "Started",
    ]);
    expect(result.removed).toBe(1);
    expect(shelfRow("Untouched")).toBeUndefined();
    expect(shelfRow("Great")).toBeDefined();
  });

  it("keeps a game you corrected a fact on", () => {
    const corrected = [ratedWiiGame(7, "Corrected", 65)];
    fill(corrected, 60);
    // A correction is authored data, like a note (session 13).
    getDb()
      .prepare(`UPDATE games SET play_modes_override = '["Local Co-op"]' WHERE id = ?`)
      .run(shelfRow("Corrected")!.id);
    const { plan } = fill(corrected, 70);
    expect(plan.remove).toEqual([]);
    expect(plan.keptDespiteCutoff.map((g) => g.title)).toEqual(["Corrected"]);
    expect(shelfRow("Corrected")).toBeDefined();
  });

  it("never removes a pasted game", () => {
    importShelfTitles("Pasted Game", "wii");
    const { plan } = fill([ratedWiiGame(7, "Pasted Game", 40)], 60);
    expect(plan.remove).toEqual([]);
    expect(plan.keptDespiteCutoff.map((g) => g.title)).toEqual(["Pasted Game"]);
    expect(shelfRow("Pasted Game")).toBeDefined();
  });

  it("brings a removed game back when the cutoff is lowered again", () => {
    fill(games, 70);
    const { plan } = fill(games, 60);
    expect(plan.add.map((g) => g.title)).toEqual(["Untouched"]);
  });

  it("leaves a game alone when the catalogue no longer has it", () => {
    const { plan } = fill([ratedWiiGame(6, "Great", 90)], 70);
    expect(plan.remove).toEqual([]);
    expect(shelfRow("Untouched")).toBeDefined();
  });
});

describe("applying a preview", () => {
  it("refuses, and writes nothing, when the shelf changed since the preview", () => {
    const catalogue = classifyCatalogue(CATALOGUE);
    const plan = planShelfFill(catalogue, 60);
    importShelfTitles("Super Mario Galaxy", "wii");
    expect(() => applyShelfFill(catalogue, 60, plan.fingerprint)).toThrow(StaleShelfPlanError);
    expect((getDb().prepare("SELECT COUNT(*) AS n FROM games").get() as { n: number }).n).toBe(1);
  });
});

describe("review fixes: what a refresh may remove", () => {
  it.each([
    ["hidden", "hidden = 1"],
    ["Never recommend", "never_recommend = 1"],
    ["Less like this", "taste_feedback = -1"],
    ["a difficulty override", "difficulty_override = 3"],
    ["a snooze", "snoozed_until = '2027-01-01T04:00:00.000Z'"],
    ["a status you set", "status_changed_at = '2026-12-01T00:00:00.000Z'"],
  ])("keeps a game with %s when the cutoff rises", (_label, set) => {
    fill([ratedWiiGame(1, "Example", 65)], 60);
    getDb().exec(`UPDATE games SET ${set}`);
    const { plan, result } = fill([ratedWiiGame(1, "Example", 65)], 70);
    expect(plan.remove).toEqual([]);
    expect(plan.keptDespiteCutoff.map((g) => g.title)).toEqual(["Example"]);
    expect(result.removed).toBe(0);
  });

  it("refuses a preview made before you hid the game it would remove", () => {
    fill([ratedWiiGame(1, "Example", 65)], 60);
    const catalogue = classifyCatalogue([ratedWiiGame(1, "Example", 65)]);
    const plan = planShelfFill(catalogue, 70);
    expect(plan.remove).toHaveLength(1);
    getDb().exec("UPDATE games SET hidden = 1");
    expect(() => applyShelfFill(catalogue, 70, plan.fingerprint)).toThrow(StaleShelfPlanError);
    expect(shelfRow("Example")).toBeDefined();
  });
});

describe("review fixes: two IGDB entries that spell the same", () => {
  const low = ratedWiiGame(1, "Example", 40);
  const deluxe = ratedWiiGame(2, "Example: Deluxe Edition", 90);

  it.each([
    ["in id order", [low, deluxe]],
    ["in reverse order", [deluxe, low]],
  ])("stay two games, and three identical runs settle after the first (%s)", (_o, games) => {
    const runs = [fill(games, 60), fill(games, 60), fill(games, 60)].map((r) => r.result);
    expect(runs.map((r) => [r.added, r.removed])).toEqual([
      [1, 0],
      [0, 0],
      [0, 0],
    ]);
    expect(shelfRow("Example: Deluxe Edition")?.igdb_id).toBe(2);
  });

  it("both go on the shelf when both clear the cutoff, and stay put", () => {
    const both = [ratedWiiGame(1, "Example", 70), deluxe];
    expect(fill(both, 60).result.added).toBe(2);
    expect(fill(both, 60).plan).toMatchObject({ add: [], remove: [], alreadyOnShelf: 2 });
  });

  it("never removes a game on another entry's rating", () => {
    fill([deluxe], 60);
    const { plan } = fill([low, deluxe], 60);
    expect(plan.remove).toEqual([]);
    expect(shelfRow("Example: Deluxe Edition")).toBeDefined();
  });
});

describe("review fixes: classification", () => {
  it("doesn't apply a Wii download keyword to the GameCube disc", () => {
    const both = {
      ...TWILIGHT_PRINCESS,
      keywords: [{ name: "Virtual Console" }],
    };
    const c = classifyCatalogue([both]);
    expect(c.accepted.map((g) => g.platform)).toEqual(["gamecube"]);
    expect(c.rejected.map((g) => g.platform)).toEqual(["wii"]);
  });

  it("counts what was left out, by reason", () => {
    const plan = planShelfFill(classifyCatalogue(CATALOGUE), 60);
    expect(plan.excluded).toEqual([
      { reason: "no North American release on this console", count: 2 },
      { reason: "never released", count: 1 },
      { reason: "not a game of its own (bundle)", count: 1 },
      { reason: "not a game of its own (dlc)", count: 1 },
      { reason: "Virtual Console (a download, not a disc)", count: 1 },
      { reason: "WiiWare (a download, not a disc)", count: 1 },
    ]);
  });
});
