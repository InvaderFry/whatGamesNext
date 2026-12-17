import { beforeEach, describe, expect, it } from "vitest";
import Database from "better-sqlite3";
import request from "supertest";
import { setDbForTests, getDb } from "../db.js";
import { createApp } from "../app.js";
import { gameRef, recordPlaytime } from "../lib/activity.js";
import { buildRecap, openRecap } from "../lib/recap.js";
import { useTempDataDir } from "../test-data-dir.js";

useTempDataDir();

const app = createApp();
const DAY = 86_400_000;
const ago = (days: number) => new Date(Date.now() - days * DAY).toISOString();

type Seed = {
  title: string;
  status?: string;
  ownership?: "owned" | "borrowable" | "borrowed";
  finished_at?: string | null;
  last_played_at?: string | null;
  metacritic?: number;
};

function seed(g: Seed): number {
  const ownership = g.ownership ?? "owned";
  const shelf = ownership !== "owned";
  const info = getDb()
    .prepare(
      `INSERT INTO games (title, normalized_title, store, platform, ownership, shelf_source,
         metacritic, hltb_main, status, finished_at, last_played_at, borrowed_at)
       VALUES (@title, @norm, @store, @platform, @ownership, @source, @metacritic, 10, @status,
         @finished_at, @last_played_at, @borrowed_at)`,
    )
    .run({
      title: g.title,
      norm: g.title.toLowerCase(),
      store: shelf ? "shelf" : "steam",
      platform: shelf ? "wii" : "pc",
      ownership,
      source: shelf ? "pasted" : null,
      metacritic: g.metacritic ?? 80,
      status: g.status ?? "unplayed",
      finished_at: g.finished_at ?? null,
      last_played_at: g.last_played_at ?? null,
      borrowed_at: ownership === "borrowed" ? ago(3) : null,
    });
  return Number(info.lastInsertRowid);
}

const setVisit = (at: string) =>
  getDb()
    .prepare(
      `INSERT INTO sync_meta (key, value) VALUES ('recap_visit', ?)
       ON CONFLICT (key) DO UPDATE SET value = excluded.value`,
    )
    .run(at);
const visit = () =>
  (
    getDb().prepare("SELECT value FROM sync_meta WHERE key = 'recap_visit'").get() as
      { value: string } | undefined
  )?.value ?? null;
const open = async () => (await request(app).post("/api/recap/open")).body.recap;

beforeEach(() => setDbForTests(new Database(":memory:")));

describe("POST /api/recap/open", () => {
  it("shows nothing on a first run with no history, and records the visit", async () => {
    expect(await open()).toBeNull();
    expect(visit()).not.toBeNull();
  });

  it("shows nothing on a first run even with a library, since there's no visit to recap from", async () => {
    seed({ title: "Hades" });
    expect(await open()).toBeNull();
  });

  it("shows the recap after a gap, and not again in a second tab", async () => {
    seed({ title: "Hades" });
    setVisit(ago(8));
    const recap = await open();
    expect(recap.pick.title).toBe("Hades");
    expect(await open()).toBeNull();
  });

  it("shows nothing within the gap, and leaves the visit where it was", async () => {
    seed({ title: "Hades" });
    const at = ago(3);
    setVisit(at);
    expect(await open()).toBeNull();
    expect(visit()).toBe(at);
  });

  it("keeps the visit when there's nothing at all to say, so the first real recap covers it", async () => {
    const at = ago(30);
    setVisit(at);
    expect(await open()).toBeNull();
    expect(visit()).toBe(at);
  });

  it("stays quiet when turned off in Settings", async () => {
    seed({ title: "Hades" });
    setVisit(ago(30));
    await request(app).put("/api/recap/settings").send({ gapDays: 0 }).expect(200);
    expect(await open()).toBeNull();
  });

  it("follows a shorter gap from Settings", async () => {
    seed({ title: "Hades" });
    setVisit(ago(4));
    expect(await open()).toBeNull();
    await request(app).put("/api/recap/settings").send({ gapDays: 3 }).expect(200);
    expect(await open()).not.toBeNull();
  });
});

describe("POST /api/recap/dismiss", () => {
  it("records the dismissal without moving the visit past what the card covered", async () => {
    seed({ title: "Hades" });
    setVisit(ago(8));
    const recap = await open();
    // Left open for a while, then closed: the next recap still starts when
    // this one was shown, so nothing played meanwhile is skipped.
    const res = await request(app)
      .post("/api/recap/dismiss")
      .send({ shownAt: recap.shownAt })
      .expect(200);
    expect(res.body.dismissed).toBe(true);
    expect(visit()).toBe(recap.shownAt);
    expect(await open()).toBeNull();
  });

  it("ignores an old tab's dismissal once a newer recap has been shown", async () => {
    seed({ title: "Hades" });
    setVisit(ago(20));
    const old = openRecap(new Date(Date.now() - 10 * DAY))!;
    // Another device, a gap later, gets the next recap.
    const newer = openRecap(new Date())!;
    const res = await request(app)
      .post("/api/recap/dismiss")
      .send({ shownAt: old.shownAt })
      .expect(200);
    expect(res.body.dismissed).toBe(false);
    expect(visit()).toBe(newer.shownAt);
  });

  it("refuses a dismissal that doesn't name its recap", async () => {
    await request(app).post("/api/recap/dismiss").send({}).expect(400);
  });
});

describe("recap settings", () => {
  it("defaults to a week", async () => {
    const res = await request(app).get("/api/recap/settings").expect(200);
    expect(res.body).toEqual({ gapDays: 7, lastVisit: null });
  });

  it("refuses a gap Settings doesn't offer", async () => {
    await request(app).put("/api/recap/settings").send({ gapDays: 5 }).expect(400);
    await request(app).put("/api/recap/settings").send({ gapDays: "7" }).expect(400);
  });
});

describe("what the recap says", () => {
  it("adds up what was played since the visit, most played first", () => {
    const hades = seed({ title: "Hades", status: "playing" });
    const celeste = seed({ title: "Celeste", status: "playing" });
    recordPlaytime(gameRef(hades), 100, ago(20));
    recordPlaytime(gameRef(celeste), 50, ago(20));
    // Before the visit: not this recap's.
    recordPlaytime(gameRef(hades), 160, ago(12));
    recordPlaytime(gameRef(hades), 220, ago(5));
    recordPlaytime(gameRef(hades), 250, ago(2));
    recordPlaytime(gameRef(celeste), 200, ago(2));
    const recap = buildRecap(ago(10), new Date())!;
    expect(recap.played.map((p) => [p.title, p.minutes])).toEqual([
      ["Celeste", 150],
      ["Hades", 90],
    ]);
    expect(recap.minutes).toBe(240);
    expect(recap.gamesPlayed).toBe(2);
  });

  it("says when the first sync after the visit may hold hours from before it", () => {
    const hades = seed({ title: "Hades", status: "playing" });
    const [before, after] = [ago(20), ago(2)];
    recordPlaytime(gameRef(hades), 100, before);
    // No sync between those two; the visit was in the middle.
    recordPlaytime(gameRef(hades), 400, after);
    const since = ago(10);
    const recap = buildRecap(since, new Date())!;
    expect(recap.played[0]).toMatchObject({ minutes: 300, from: before, to: after });
    expect(Date.parse(recap.earliest!)).toBeLessThan(Date.parse(since));
  });

  it("gives no start when any of a game's entries has none, rather than a range that excludes it", () => {
    const insert = getDb().prepare(
      `INSERT INTO activity (key, game_id, title, normalized_title, platform, kind, source,
         observed_at, since_at, minutes)
       VALUES (?, NULL, 'Hades', 'hades', 'pc', 'playtime', 'sync', ?, ?, ?)`,
    );
    const [older, from, to] = [ago(6), ago(4), ago(2)];
    // Recorded before session 16 kept a start.
    insert.run("a", older, null, 60);
    insert.run("b", to, from, 90);
    const line = buildRecap(ago(8), new Date())!.played[0];
    expect(line).toMatchObject({ minutes: 150, from: null, to });
  });

  it("keeps two unlinked same-titled games apart by the ids they were recorded with", () => {
    const insert = getDb().prepare(
      `INSERT INTO activity (key, game_id, title, normalized_title, platform, steam_appid,
         kind, source, observed_at, minutes)
       VALUES (?, NULL, 'DOOM', 'doom', 'pc', ?, 'playtime', 'sync', ?, ?)`,
    );
    insert.run("a", 2280, ago(3), 60);
    insert.run("b", 379720, ago(2), 90);
    const recap = buildRecap(ago(8), new Date())!;
    expect(recap.gamesPlayed).toBe(2);
    expect(recap.played.map((p) => p.minutes)).toEqual([90, 60]);
    expect(new Set(recap.played.map((p) => p.key)).size).toBe(2);
  });

  it("lists finishes since the visit, counting a date typed on the visit's own day", () => {
    const since = ago(10);
    const d = new Date(since);
    const pad = (n: number) => String(n).padStart(2, "0");
    const sameDay = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
    seed({ title: "Inscryption", status: "finished", finished_at: ago(3) });
    seed({ title: "Typed in", status: "finished", finished_at: sameDay });
    seed({ title: "Long ago", status: "finished", finished_at: ago(40) });
    // Returned to your friend: out of Stats and History's finishes, so out of here too.
    seed({
      title: "Returned disc",
      status: "finished",
      finished_at: ago(2),
      ownership: "borrowable",
    });
    const titles = buildRecap(since, new Date())!.finished.map((f) => f.title);
    expect(titles.sort()).toEqual(["Inscryption", "Typed in"]);
  });

  it("names the stalled game played most recently, as Continue groups it", () => {
    seed({ title: "Old stall", status: "playing", last_played_at: ago(300) });
    seed({ title: "Newer stall", status: "playing", last_played_at: ago(120) });
    seed({ title: "Still going", status: "playing", last_played_at: ago(20) });
    const recap = buildRecap(ago(8), new Date())!;
    expect(recap.stalled).toMatchObject({ title: "Newer stall", days: 120 });
  });

  it("has no stalled game when nothing has sat for three months", () => {
    seed({ title: "Still going", status: "playing", last_played_at: ago(20) });
    expect(buildRecap(ago(8), new Date())!.stalled).toBeNull();
  });

  it("picks tonight's game as Play next would, leaving the borrowable shelf out", () => {
    seed({ title: "Decent", metacritic: 70 });
    seed({ title: "Friend's disc", metacritic: 99, ownership: "borrowable" });
    seed({ title: "Great", metacritic: 95 });
    const recap = buildRecap(ago(8), new Date())!;
    expect(recap.pick?.title).toBe("Great");
    expect(recap.pick?.reason).toBeTruthy();
  });

  it("picks the first card the Recommend page opens on, budget included", async () => {
    // Long and great, which a 20-hour Finish within budget ranks below short and good.
    getDb()
      .prepare(
        `INSERT INTO games (title, normalized_title, store, platform, metacritic, hltb_main)
         VALUES ('Epic', 'epic', 'steam', 'pc', 97, 120), ('Short', 'short', 'steam', 'pc', 85, 8)`,
      )
      .run();
    const page = await request(app).get(
      "/api/recommend?mode=play-next&time=finish-within&budget=20",
    );
    expect(buildRecap(ago(8), new Date())!.pick?.title).toBe(page.body.results[0].game.title);
  });

  it("is due only once even when opened twice at the same moment", () => {
    seed({ title: "Hades" });
    setVisit(ago(8));
    const now = new Date();
    expect(openRecap(now)).not.toBeNull();
    expect(openRecap(now)).toBeNull();
  });
});
