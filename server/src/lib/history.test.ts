import { beforeEach, describe, expect, it, vi } from "vitest";
import Database from "better-sqlite3";
import request from "supertest";
import { setDbForTests, getDb } from "../db.js";
import { createApp } from "../app.js";
import { useTempDataDir } from "../test-data-dir.js";
import { upsertSteamGames } from "./library.js";
import { listActivity } from "./activity.js";
import { HISTORY_WEEKS_PER_PAGE, weekStart } from "./history.js";
import { borrowGame, importShelfTitles, removeFromShelf } from "./shelf.js";

useTempDataDir();

vi.mock("../sources/steam.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../sources/steam.js")>();
  return { ...actual, fetchOwnedGames: vi.fn(), fetchRecentlyPlayed: vi.fn(async () => []) };
});

const app = createApp();

beforeEach(() => {
  setDbForTests(new Database(":memory:"));
  recordingSince("2026-01-01T00:00:00.000Z");
  vi.useRealTimers();
});

function recordingSince(at: string) {
  getDb().prepare("UPDATE sync_meta SET value = ? WHERE key = 'activity_since'").run(at);
}

const APPIDS = ["Hades", "Celeste", "Control"];

/** One Steam sync seeing these lifetime counters, at a fixed time. */
function sync(at: string, games: Record<string, number>) {
  vi.useFakeTimers({ now: new Date(at), toFake: ["Date"] });
  upsertSteamGames(
    Object.keys(games).map((name) => ({
      appid: APPIDS.indexOf(name) + 100,
      name,
      playtime_forever: games[name],
    })),
  );
  vi.useRealTimers();
}

const idOf = (title: string) =>
  (getDb().prepare("SELECT id FROM games WHERE title = ?").get(title) as { id: number }).id;

function setGenres(title: string, genres: string[], main: number | null = null) {
  getDb()
    .prepare("UPDATE games SET genres = ?, hltb_main = ? WHERE title = ?")
    .run(JSON.stringify(genres), main, title);
}

async function patchAt(at: string, title: string, body: object) {
  vi.useFakeTimers({ now: new Date(at), toFake: ["Date"] });
  const res = await request(app)
    .patch(`/api/games/${idOf(title)}`)
    .send(body);
  vi.useRealTimers();
  expect(res.status).toBe(200);
}

const history = async (offset = 0) =>
  (await request(app).get(`/api/history?offset=${offset}`)).body;
const review = async (year: number) =>
  (await request(app).get(`/api/stats/year?year=${year}`)).body;

describe("weekStart", () => {
  it("starts the week on Monday, in local time", () => {
    // Wednesday 9 December 2026, and a finish date typed as a calendar day.
    expect(weekStart("2026-12-09T12:00:00.000Z")).toBe("2026-12-07");
    expect(weekStart("2026-12-13")).toBe("2026-12-07");
    expect(weekStart("2026-12-14")).toBe("2026-12-14");
  });
});

describe("History, week by week", () => {
  it("labels hours by the sync before and the sync that saw them", async () => {
    sync("2026-12-02T12:00:00Z", { Hades: 30 });
    sync("2026-12-03T12:00:00Z", { Hades: 30 });
    sync("2026-12-09T12:00:00Z", { Hades: 150 });

    const { weeks } = await history();
    expect(weeks).toHaveLength(1);
    expect(weeks[0].start).toBe("2026-12-07");
    expect(weeks[0].minutes).toBe(120);
    // The 3 Dec sync saw nothing new, but it did see the game: the two hours
    // were played after it, not any time since 2 Dec.
    expect(weeks[0].played).toEqual([
      expect.objectContaining({
        title: "Hades",
        minutes: 120,
        from: "2026-12-03T12:00:00.000Z",
        to: "2026-12-09T12:00:00.000Z",
      }),
    ]);
  });

  it("puts one line per game in a week, spanning every sync that saw hours", async () => {
    sync("2026-12-07T12:00:00Z", { Hades: 0, Celeste: 0 });
    sync("2026-12-08T12:00:00Z", { Hades: 60, Celeste: 10 });
    sync("2026-12-10T12:00:00Z", { Hades: 100, Celeste: 10 });

    const [week] = (await history()).weeks;
    expect(
      week.played.map((p: { title: string; minutes: number }) => [p.title, p.minutes]),
    ).toEqual([
      ["Hades", 100],
      ["Celeste", 10],
    ]);
    const hades = week.played[0];
    expect([hades.from, hades.to]).toEqual([
      "2026-12-07T12:00:00.000Z",
      "2026-12-10T12:00:00.000Z",
    ]);
  });

  it("shows starts, finishes and abandons in the week they happened, newest week first", async () => {
    sync("2026-12-01T12:00:00Z", { Hades: 0, Celeste: 0, Control: 0 });
    sync("2026-12-02T12:00:00Z", { Hades: 200, Celeste: 0, Control: 0 });
    await patchAt("2026-12-09T12:00:00Z", "Celeste", { status: "playing" });
    await patchAt("2026-12-09T13:00:00Z", "Control", { status: "abandoned" });
    await patchAt("2026-12-16T12:00:00Z", "Hades", { status: "finished" });

    const { weeks } = await history();
    expect(weeks.map((w: { start: string }) => w.start)).toEqual([
      "2026-12-14",
      "2026-12-07",
      "2026-11-30",
    ]);
    const titles = (marks: { title: string; source: string }[]) =>
      marks.map((m) => `${m.title} (${m.source})`);
    expect(titles(weeks[0].finished)).toEqual(["Hades (manual)"]);
    expect(titles(weeks[1].started)).toEqual(["Celeste (manual)"]);
    expect(titles(weeks[1].abandoned)).toEqual(["Control (manual)"]);
    // The sync promoted Hades on its hours: an inference, and labelled as one.
    expect(titles(weeks[2].started)).toEqual(["Hades (sync)"]);
  });

  it("counts finishes by finish date, as Stats does, even before recording began", async () => {
    sync("2026-12-01T12:00:00Z", { Hades: 0 });
    await patchAt("2026-12-09T12:00:00Z", "Hades", {
      status: "finished",
      finished_at: "2019-06-12",
    });

    const { weeks } = await history();
    expect(weeks.map((w: { start: string }) => w.start)).toEqual(["2019-06-10"]);
    expect(weeks[0].finished[0].title).toBe("Hades");
  });

  it("keeps a returned and removed borrowed disc's hours", async () => {
    importShelfTitles("Wii Sports", "wii");
    const id = idOf("Wii Sports");
    borrowGame(id);
    getDb()
      .prepare(
        `INSERT INTO activity (key, game_id, title, normalized_title, platform, kind, source,
           observed_at, minutes) VALUES ('k1', ?, 'Wii Sports', 'wii sports', 'wii', 'playtime',
           'manual', '2026-12-09T12:00:00.000Z', 90)`,
      )
      .run(id);
    removeFromShelf(id);

    const [week] = (await history()).weeks;
    expect(week.played).toEqual([
      expect.objectContaining({ title: "Wii Sports", platform: "wii", minutes: 90 }),
    ]);
  });

  it("pages through weeks, saying whether there are more", async () => {
    const weeks = HISTORY_WEEKS_PER_PAGE + 2;
    const at = (week: number) => new Date(Date.UTC(2026, 0, 7 + week * 7, 12)).toISOString();
    sync(at(0), { Hades: 0 });
    for (let w = 1; w <= weeks; w++) sync(at(w), { Hades: w * 10 });

    const first = await history();
    expect(first.weeks).toHaveLength(HISTORY_WEEKS_PER_PAGE);
    expect(first.more).toBe(true);
    const second = await history(HISTORY_WEEKS_PER_PAGE);
    expect(second.weeks).toHaveLength(2);
    expect(second.more).toBe(false);
    expect(second.weeks[1].start).toBe(weekStart(at(1)));
  });

  it("is empty, with the recording date, before anything is recorded", async () => {
    const body = await history();
    expect(body).toEqual({ since: "2026-01-01T00:00:00.000Z", weeks: [], more: false });
  });
});

describe("Year in review", () => {
  it("totals match the snapshots behind them", async () => {
    sync("2026-03-01T12:00:00Z", { Hades: 0, Celeste: 0, Control: 0 });
    sync("2026-03-08T12:00:00Z", { Hades: 300, Celeste: 30, Control: 0 });
    sync("2026-06-01T12:00:00Z", { Hades: 420, Celeste: 30, Control: 90 });
    setGenres("Hades", ["Action", "Roguelike"], 21);
    setGenres("Celeste", ["Platformer"], 8);
    await patchAt("2026-06-02T12:00:00Z", "Celeste", { status: "finished" });
    await patchAt("2026-06-03T12:00:00Z", "Hades", { status: "finished" });
    await patchAt("2026-06-04T12:00:00Z", "Control", { status: "abandoned" });

    const body = await review(2026);
    const snapshots = listActivity().filter((e) => e.kind === "playtime");
    const minutes = snapshots.reduce((sum, e) => sum + (e.minutes ?? 0), 0);
    expect(body.hours).toBe(Math.round(minutes / 6) / 10);
    expect(body.hours).toBe(9);
    expect(body.gamesPlayed).toBe(3);
    expect(body.mostPlayed).toEqual([
      { title: "Hades", platform: "pc", hours: 7 },
      { title: "Control", platform: "pc", hours: 1.5 },
      { title: "Celeste", platform: "pc", hours: 0.5 },
    ]);
    // Control has no genres, so its hours are in the total and nowhere here.
    expect(body.genres).toEqual([
      { genre: "Action", hours: 7 },
      { genre: "Roguelike", hours: 7 },
      { genre: "Platformer", hours: 0.5 },
    ]);
    // Only Hades passed the two hours a sync promotes on.
    expect(body.started).toBe(1);
    expect(body.abandoned).toBe(1);
    expect(body.longestFinished).toMatchObject({ title: "Hades", hours: 21 });
    expect(body).toMatchObject({ empty: false, beforeRecording: false, partial: false });
  });

  it("counts the same finishes as Stats", async () => {
    sync("2026-03-01T12:00:00Z", { Hades: 0, Celeste: 0 });
    await patchAt("2026-03-02T12:00:00Z", "Hades", { status: "finished" });
    await patchAt("2026-03-02T13:00:00Z", "Celeste", {
      status: "finished",
      finished_at: "2025-12-31",
    });

    const stats = (await request(app).get("/api/stats")).body;
    const year = (y: string) =>
      stats.finishedByYear.find((r: { year: string }) => r.year === y)?.n ?? 0;
    expect((await review(2026)).finished).toBe(year("2026"));
    expect((await review(2025)).finished).toBe(year("2025"));
    expect((await review(2025)).finished).toBe(1);
  });

  it("says recording started partway through the year", async () => {
    recordingSince("2026-12-01T09:00:00.000Z");
    sync("2026-12-02T12:00:00Z", { Hades: 0 });
    sync("2026-12-09T12:00:00Z", { Hades: 60 });
    expect(await review(2026)).toMatchObject({
      since: "2026-12-01T09:00:00.000Z",
      partial: true,
      beforeRecording: false,
      empty: false,
      hours: 1,
    });
  });

  it("says a year before recording has no history rather than showing zeros", async () => {
    recordingSince("2026-12-01T09:00:00.000Z");
    sync("2026-12-02T12:00:00Z", { Hades: 0 });
    sync("2026-12-09T12:00:00Z", { Hades: 60 });
    expect(await review(2025)).toMatchObject({ year: 2025, beforeRecording: true, empty: true });
    expect((await review(2026)).years).toContain(2026);
  });

  it("offers every year with activity or a finish", async () => {
    sync("2026-03-01T12:00:00Z", { Hades: 0 });
    await patchAt("2026-03-02T12:00:00Z", "Hades", {
      status: "finished",
      finished_at: "2021-05-01",
    });
    expect((await review(2026)).years).toEqual([2026, 2021]);
  });

  it("reads an unreadable year as this one", async () => {
    const body = (await request(app).get("/api/stats/year?year=soon")).body;
    expect(body.year).toBe(new Date().getFullYear());
  });
});
