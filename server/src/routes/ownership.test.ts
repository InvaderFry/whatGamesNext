import { beforeEach, describe, expect, it } from "vitest";
import Database from "better-sqlite3";
import request from "supertest";
import { setDbForTests, getDb } from "../db.js";
import { createApp } from "../app.js";
import { useTempDataDir } from "../test-data-dir.js";

useTempDataDir();

/**
 * Which games each view includes, by ownership (session 10). The rules are
 * deliberately different per view, so this pins them all in one place before
 * anything consolidates them: a change here should be a decision, not an
 * accident.
 *
 * | View                         | Owned | Borrowable | Borrowed |
 * | ---------------------------- | :---: | :--------: | :------: |
 * | Recommend, switch off        |  yes  |     no     |   yes    |
 * | Recommend, switch on         |  yes  |    yes     |   yes    |
 * | Library, default             |  yes  |    yes     |   yes    |
 * | Library, "mine"              |  yes  |     no     |   yes    |
 * | Stats (every figure)         |  yes  |     no     |   yes    |
 * | Continue: In progress        |  yes  |     no     |    no    |
 * | Continue: Borrowed group     |  no   |     no     |   yes    |
 * | Library and Friends exports  |  yes  |     no     |    no    |
 * | Backup (if you wrote on it)  |  yes  |    yes     |   yes    |
 */

const app = createApp();

type Seed = {
  title: string;
  ownership: "owned" | "borrowable" | "borrowed";
  status?: string;
  finished_at?: string;
  personal_rating?: number;
  was_borrowed?: number;
};

function seed(g: Seed) {
  const shelf = g.ownership !== "owned";
  getDb()
    .prepare(
      `INSERT INTO games (title, normalized_title, store, platform, ownership, shelf_source,
         metacritic, hltb_main, status, finished_at, personal_rating, was_borrowed, borrowed_at,
         status_changed_at)
       VALUES (@title, @norm, @store, @platform, @ownership, @source,
         85, 10, @status, @finished_at, @personal_rating, @was_borrowed, @borrowed_at,
         @status_changed_at)`,
    )
    .run({
      title: g.title,
      norm: g.title.toLowerCase(),
      store: shelf ? "shelf" : "steam",
      platform: shelf ? "wii" : "pc",
      ownership: g.ownership,
      source: shelf ? "pasted" : null,
      status: g.status ?? "unplayed",
      finished_at: g.finished_at ?? null,
      personal_rating: g.personal_rating ?? null,
      was_borrowed: g.was_borrowed ?? (g.ownership === "borrowed" ? 1 : 0),
      borrowed_at: g.ownership === "borrowed" ? "2026-12-01T00:00:00.000Z" : null,
      // Set so neither the seed nor a request promotes a status behind the test's back.
      status_changed_at: "2026-12-01T00:00:00.000Z",
    });
}

const titles = (games: { title: string }[]) => games.map((g) => g.title).sort();
const recommended = async (q = "") =>
  titles(
    (await request(app).get(`/api/recommend?mode=play-next${q}`)).body.results.map(
      (r: { game: { title: string } }) => r.game,
    ),
  );

beforeEach(() => {
  setDbForTests(new Database(":memory:"));
  seed({ title: "Owned", ownership: "owned" });
  seed({ title: "Borrowable", ownership: "borrowable" });
  seed({ title: "Borrowed", ownership: "borrowed" });
});

describe("which games each view includes, by ownership", () => {
  it("recommends owned and borrowed games, and borrowable ones only with the switch on", async () => {
    expect(await recommended()).toEqual(["Borrowed", "Owned"]);
    expect(await recommended("&shelf=1")).toEqual(["Borrowable", "Borrowed", "Owned"]);
  });

  it("lists every game in the Library by default, and leaves borrowable out of mine", async () => {
    const list = async (q: string) =>
      titles((await request(app).get(`/api/games?${q}`)).body.games);
    expect(await list("")).toEqual(["Borrowable", "Borrowed", "Owned"]);
    expect(await list("availability=mine")).toEqual(["Borrowed", "Owned"]);
  });

  it("counts owned and borrowed games in every Stats figure, never borrowable ones", async () => {
    const db = getDb();
    db.prepare(
      "UPDATE games SET status = 'finished', finished_at = '2026-06-01', personal_rating = 8",
    ).run();
    db.prepare("UPDATE games SET playtime_minutes = 60, genres = '[\"Puzzle\"]'").run();
    const stats = (await request(app).get("/api/stats")).body;
    expect(stats.statusCounts.finished).toBe(2);
    expect(stats.finishedByYear).toEqual([{ year: "2026", n: 2 }]);
    expect(stats.personal.rated).toBe(2);
    expect(stats.genres).toEqual([{ genre: "Puzzle", games: 2, hours: 2 }]);

    db.prepare("UPDATE games SET status = 'unplayed', finished_at = NULL").run();
    const backlog = (await request(app).get("/api/stats")).body.backlog;
    expect(backlog.games).toBe(2);
  });

  it("drops a finished game from Stats once its disc goes back (pending an owner decision)", async () => {
    // Returning a disc makes it borrowable again, and Stats leave borrowable
    // games out, so a game you finished stops counting as finished. Recorded
    // as-is in session 10; see its session notes.
    seed({
      title: "Returned",
      ownership: "borrowable",
      status: "finished",
      finished_at: "2026-06-01",
      personal_rating: 9,
      was_borrowed: 1,
    });
    const stats = (await request(app).get("/api/stats")).body;
    expect(stats.statusCounts.finished).toBe(0);
    expect(stats.finishedByYear).toEqual([]);
    expect(stats.personal.rated).toBe(0);
  });

  it("continues owned games in progress, and groups borrowed discs on their own", async () => {
    getDb().prepare("UPDATE games SET status = 'playing'").run();
    const games = (await request(app).get("/api/continue")).body.games as {
      title: string;
      activity: string;
    }[];
    expect(games.map((g) => [g.title, g.activity === "borrowed"])).toEqual([
      ["Owned", false],
      ["Borrowed", true],
    ]);
  });

  it("exports only owned games, in the library export and the Friends file", async () => {
    const library = await request(app).get("/api/library-export?format=json");
    expect(titles(library.body.games)).toEqual(["Owned"]);
    const friends = await request(app).get("/api/library-export?format=json&comparison=1");
    expect(titles(friends.body.games)).toEqual(["Owned"]);
  });

  it("backs up every game you wrote something on, shelf games included", async () => {
    getDb().prepare("UPDATE games SET notes = 'note'").run();
    const backup = (await request(app).get("/api/export")).body;
    expect(titles(backup.games)).toEqual(["Borrowable", "Borrowed", "Owned"]);
  });
});
