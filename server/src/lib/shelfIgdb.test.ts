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

  it("sends a game IGDB can't place to Needs review instead of guessing", () => {
    expect(verdict(WORLDWIDE_ONLY)).toMatch(/^review: .*worldwide/);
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
    expect(plan.belowCutoff).toBe(1);
  });

  it("refuses a cutoff that isn't a half star", () => {
    expect(() => planShelfFill(classifyCatalogue(games), 65)).toThrow(/steps of 10/);
  });
});

describe("filling the shelf", () => {
  it("adds borrowable IGDB games with their id, ratings and North American release", () => {
    const { result } = fill();
    expect(result.added).toBe(7);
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
    expect(again).toMatchObject({ add: [], remove: [], alreadyOnShelf: 7 });
  });

  it("lists Needs review games without importing them", () => {
    const { plan } = fill();
    expect(plan.needsReview.map((g) => g.title).sort()).toEqual([
      "Cubivore: Survival of the Fittest",
      "Pinball Hall of Fame: The Williams Collection",
    ]);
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
