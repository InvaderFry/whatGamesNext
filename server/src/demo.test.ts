import { beforeEach, describe, expect, it } from "vitest";
import Database from "better-sqlite3";
import request from "supertest";
import { setDbForTests, getDb } from "./db.js";
import { createApp } from "./app.js";
import { seedDemoData } from "./demo.js";

/**
 * The demo library exists so someone can clone this and see a working app with
 * no API keys — which only holds if every mode actually returns something. It's
 * curated to make that true, so a new mode or a scoring change can quietly
 * break the promise without breaking anything else.
 */

const app = createApp();

const MODES = [
  "play-next",
  "tonight",
  "quick-wins",
  "backlog-shame",
  "hidden-gems",
  "classics-missed",
  "surprise",
];

beforeEach(() => {
  setDbForTests(new Database(":memory:"));
});

describe("demo seed", () => {
  it("seeds once and then leaves an existing library alone", () => {
    expect(seedDemoData()).toBeGreaterThan(0);
    const count = () =>
      (getDb().prepare("SELECT COUNT(*) AS n FROM games").get() as { n: number }).n;
    const seeded = count();

    expect(seedDemoData()).toBe(0);
    expect(count()).toBe(seeded);
  });

  it("gives every recommendation mode something to show", async () => {
    seedDemoData();
    for (const mode of MODES) {
      const res = await request(app).get(`/api/recommend?mode=${mode}&budget=20`);
      expect(res.status).toBe(200);
      expect(res.body.total, `${mode} returned nothing`).toBeGreaterThan(0);
    }
  });

  it("has shelf discs on the shortlist and one borrowed, for the borrowing views", async () => {
    seedDemoData();
    const queue = (await request(app).get("/api/queue")).body.games as {
      title: string;
      ownership: string;
    }[];
    expect(queue.filter((g) => g.ownership === "borrowable").map((g) => g.title)).toEqual([
      "Metroid Prime",
      "Super Mario Galaxy",
    ]);
    const continuing = (await request(app).get("/api/continue")).body.games as {
      title: string;
      activity: string;
    }[];
    expect(continuing.filter((g) => g.activity === "borrowed").map((g) => g.title)).toEqual([
      "Wii Sports",
    ]);
  });

  it("has weeks of history, a finish and an abandon, adding up to the library's playtime", async () => {
    seedDemoData();
    const { weeks } = (await request(app).get("/api/history")).body;
    expect(weeks.length).toBeGreaterThan(3);
    const all = (key: "finished" | "abandoned") =>
      weeks.flatMap((w: Record<string, { title: string }[]>) => w[key].map((m) => m.title));
    expect(all("finished")).toEqual(["Inscryption"]);
    expect(all("abandoned")).toEqual(["Spiritfarer"]);

    // Each played game's entries come to the 40% of its hours the history covers.
    const rows = getDb()
      .prepare(
        `SELECT g.playtime_minutes AS total, SUM(a.minutes) AS minutes FROM activity a
         JOIN games g ON g.id = a.game_id WHERE a.kind = 'playtime' GROUP BY g.id`,
      )
      .all() as { total: number; minutes: number }[];
    expect(rows.length).toBeGreaterThan(4);
    for (const r of rows) expect(r.minutes).toBe(r.total - Math.round(r.total * 0.6));

    const year = (await request(app).get("/api/stats/year")).body;
    expect(year.empty).toBe(false);
    expect(year.mostPlayed.length).toBeGreaterThan(0);
  });

  it("Console night offers the Wii and GameCube discs, saying where each one is", async () => {
    seedDemoData();
    const res = await request(app).get("/api/recommend?mode=play-next&platform=console&shelf=1");
    const reasons = (res.body.results as { reason: string }[]).map((r) => r.reason);
    expect(reasons).toHaveLength(4);
    expect(reasons.some((r) => r.endsWith("borrowed: ready to play"))).toBe(true);
    expect(reasons.some((r) => r.endsWith("on the borrowed shelf: needs collecting"))).toBe(true);
  });

  // The review's 30-minute walk through the demo, one time mode at a time.
  describe("time-budget modes", () => {
    const titles = async (query: string) =>
      (
        (await request(app).get(`/api/recommend?${query}`)).body.results as {
          game: { title: string; tags: string[]; genres: string[] };
        }[]
      ).map((r) => r.game.title);

    it("Play for 30 minutes leads with something to dip into, not a 72-hour RPG", async () => {
      seedDemoData();
      const top = await titles("mode=play-next&time=play-for&budget=0.5");
      expect(top[0]).not.toBe("Baldur's Gate 3");
      const res = await request(app).get(
        "/api/recommend?mode=play-next&time=play-for&budget=0.5&limit=3",
      );
      for (const r of res.body.results) expect(r.reason).toMatch(/dip into|one sitting/);
    });

    it("Tonight doesn't rank a game played past its estimate as nearly done", async () => {
      seedDemoData();
      const res = await request(app).get(
        "/api/recommend?mode=tonight&time=finish-within&budget=0.5",
      );
      const stardew = res.body.results.find(
        (r: { game: { title: string } }) => r.game.title === "Stardew Valley",
      );
      // 66.7h into a 52h story used to read as "0h left", a perfect fit worth
      // 0.98. Past the estimate it's neutral: nothing in progress finishes in
      // 30 minutes, so nothing here should look like it does.
      expect(stardew.score).toBeLessThan(0.8);
      expect(stardew.reason).toMatch(/time left unknown/);
    });

    it("Quick wins has something for a 30-minute session", async () => {
      seedDemoData();
      expect((await titles("mode=quick-wins&time=play-for&budget=0.5")).length).toBeGreaterThan(0);
    });

    it("Start something new favours long, unstarted games", async () => {
      seedDemoData();
      const res = await request(app).get("/api/recommend?mode=play-next&time=start-new");
      const games = res.body.results.map(
        (r: {
          game: {
            title: string;
            playtime_minutes: number;
            status: string;
            hltb_main: number | null;
          };
        }) => r.game,
      );
      expect(
        games.every(
          (g: { status: string; playtime_minutes: number }) =>
            g.status !== "playing" && g.playtime_minutes < 120,
        ),
      ).toBe(true);
      expect(games[0].hltb_main).toBeGreaterThanOrEqual(30);
    });

    it("every time mode gives Play next and Surprise me something to show", async () => {
      seedDemoData();
      for (const time of ["play-for", "finish-within", "start-new"]) {
        for (const mode of ["play-next", "surprise"]) {
          const res = await request(app).get(`/api/recommend?mode=${mode}&time=${time}&budget=1`);
          expect(res.body.total, `${mode} / ${time}`).toBeGreaterThan(0);
        }
      }
    });

    it("rejects an unknown time mode", async () => {
      const res = await request(app).get("/api/recommend?time=forever");
      expect(res.status).toBe(400);
    });
  });

  it("applies the same playtime inference a sync would", async () => {
    seedDemoData();
    // Several demo games carry real hours. Without this, 'Tonight' — which only
    // looks at games in progress — would be empty in the demo.
    const playing = (
      getDb().prepare("SELECT COUNT(*) AS n FROM games WHERE status = 'playing'").get() as {
        n: number;
      }
    ).n;
    expect(playing).toBeGreaterThan(0);

    const res = await request(app).get("/api/recommend?mode=tonight");
    expect(res.body.total).toBe(playing);
  });

  it("leaves no game claiming a difficulty it can't support", async () => {
    seedDemoData();
    const rows = getDb().prepare("SELECT title, difficulty, genres, tags FROM games").all() as {
      title: string;
      difficulty: number | null;
      genres: string;
      tags: string;
    }[];

    for (const r of rows) {
      if (r.difficulty === null) continue;
      expect(r.difficulty, `${r.title} is out of range`).toBeGreaterThanOrEqual(1);
      expect(r.difficulty, `${r.title} is out of range`).toBeLessThanOrEqual(5);
    }
  });
});
