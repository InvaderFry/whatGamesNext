import { beforeEach, describe, expect, it, vi } from "vitest";
import Database from "better-sqlite3";
import request from "supertest";
import { setDbForTests, getDb } from "../db.js";
import { createApp } from "../app.js";
import { useTempDataDir } from "../test-data-dir.js";
import { upsertSteamGames } from "./library.js";
import { activitySummary, listActivity } from "./activity.js";
import { exportBackup, importBackup, parseBackup, readRecoveryFile } from "./backup.js";
import { borrowGame, importShelfTitles, removeFromShelf, returnGame } from "./shelf.js";

useTempDataDir();

const app = createApp();

beforeEach(() => {
  setDbForTests(new Database(":memory:"));
  vi.useRealTimers();
});

/** One Steam sync seeing these lifetime counters, at a fixed time. */
function sync(at: string, games: Record<string, number>, recent: number[] = []) {
  vi.useFakeTimers({ now: new Date(at), toFake: ["Date"] });
  const appids = Object.keys(games);
  upsertSteamGames(
    appids.map((name, i) => ({ appid: 100 + i, name, playtime_forever: games[name] })),
    new Set(recent),
  );
  vi.useRealTimers();
}

const entries = () =>
  listActivity().map(({ title, kind, source, minutes, from_value, to_value, finished_at }) => ({
    title,
    kind,
    source,
    minutes,
    from_value,
    to_value,
    finished_at,
  }));
const baseline = (title: string) =>
  (
    getDb()
      .prepare(
        `SELECT b.playtime_minutes FROM activity_baseline b JOIN games g ON g.id = b.game_id
         WHERE g.title = ?`,
      )
      .get(title) as { playtime_minutes: number } | undefined
  )?.playtime_minutes;
const idOf = (title: string) =>
  (getDb().prepare("SELECT id FROM games WHERE title = ?").get(title) as { id: number }).id;

describe("playtime between syncs", () => {
  it("records only baselines on the first sync, however many hours a game already has", () => {
    sync("2026-12-01T10:00:00Z", { Hades: 30, Celeste: 0 });
    expect(entries()).toEqual([]);
    expect(baseline("Hades")).toBe(30);
    expect(baseline("Celeste")).toBe(0);
  });

  it("records nothing when a repeat sync sees the same counters", () => {
    sync("2026-12-01T10:00:00Z", { Hades: 30 });
    sync("2026-12-02T10:00:00Z", { Hades: 30 });
    expect(entries()).toEqual([]);
  });

  it("records the difference on the day a sync sees a higher counter", () => {
    sync("2026-12-01T10:00:00Z", { Hades: 30, Celeste: 10 });
    sync("2026-12-08T10:00:00Z", { Hades: 95, Celeste: 10 });
    expect(entries()).toEqual([
      expect.objectContaining({ title: "Hades", kind: "playtime", source: "sync", minutes: 65 }),
    ]);
    expect(listActivity()[0].observed_at).toBe("2026-12-08T10:00:00.000Z");
  });

  it("treats a lower counter as a new baseline, and measures the next sync from it", () => {
    sync("2026-12-01T10:00:00Z", { Hades: 100 });
    sync("2026-12-02T10:00:00Z", { Hades: 40 });
    expect(entries()).toEqual([]);
    expect(baseline("Hades")).toBe(40);
    sync("2026-12-03T10:00:00Z", { Hades: 50 });
    expect(entries()).toEqual([expect.objectContaining({ title: "Hades", minutes: 10 })]);
  });

  it("records a sync's promotion to Playing as a status change by the sync", () => {
    sync("2026-12-01T10:00:00Z", { Hades: 30 });
    sync("2026-12-02T10:00:00Z", { Hades: 200 });
    expect(entries()).toEqual([
      expect.objectContaining({ kind: "playtime", minutes: 170 }),
      expect.objectContaining({
        kind: "status",
        source: "sync",
        from_value: "unplayed",
        to_value: "playing",
      }),
    ]);
  });

  it("records a promotion from Steam's recently played list too", () => {
    sync("2026-12-01T10:00:00Z", { Hades: 30 }, [100]);
    expect(entries()).toEqual([
      expect.objectContaining({ kind: "status", from_value: "unplayed", to_value: "playing" }),
    ]);
  });
});

describe("changes made by hand", () => {
  const patch = (title: string, body: object) =>
    request(app)
      .patch(`/api/games/${idOf(title)}`)
      .send(body);

  beforeEach(() => sync("2026-12-01T10:00:00Z", { Hades: 30 }));

  it("records one entry for a status change, and none for a request that changes nothing", async () => {
    await patch("Hades", { status: "playing" });
    await patch("Hades", { status: "playing", notes: "still going" });
    expect(entries()).toEqual([
      expect.objectContaining({
        kind: "status",
        source: "manual",
        from_value: "unplayed",
        to_value: "playing",
      }),
    ]);
  });

  it("carries the finish date given, while dating the entry when it was observed", async () => {
    await patch("Hades", { status: "finished", finished_at: "2019-05-01" });
    const [entry] = listActivity();
    expect(entry).toMatchObject({ to_value: "finished", finished_at: "2019-05-01" });
    expect(entry.observed_at.slice(0, 4)).not.toBe("2019");
  });

  it("records progress with what it was and what it became", async () => {
    await patch("Hades", { progress_pct: 40 });
    await patch("Hades", { progress_pct: null });
    expect(entries()).toEqual([
      expect.objectContaining({ kind: "progress", from_value: null, to_value: "40" }),
      expect.objectContaining({ kind: "progress", from_value: "40", to_value: null }),
    ]);
  });

  it("records nothing when the change is refused", async () => {
    const res = await patch("Hades", { status: "finished", personal_rating: 11 });
    expect(res.status).toBe(400);
    expect(entries()).toEqual([]);
  });
});

describe("the borrowed shelf", () => {
  beforeEach(() => importShelfTitles("Wii Sports", "wii"));
  const patchShelf = (body: object) =>
    request(app)
      .patch(`/api/games/${idOf("Wii Sports")}`)
      .send(body);

  it("records nothing for a borrowable disc, and records a borrowed one", async () => {
    await patchShelf({ status: "playing" });
    expect(entries()).toEqual([]);
    borrowGame(idOf("Wii Sports"));
    await patchShelf({ status: "finished" });
    expect(entries()).toEqual([
      expect.objectContaining({ title: "Wii Sports", from_value: "playing", to_value: "finished" }),
    ]);
  });

  it("keeps a removed game's history, with its title and console", async () => {
    const id = idOf("Wii Sports");
    borrowGame(id);
    await patchShelf({ status: "playing" });
    returnGame(id);
    removeFromShelf(id);
    expect(listActivity()).toEqual([
      expect.objectContaining({ title: "Wii Sports", platform: "wii", to_value: "playing" }),
    ]);
  });
});

describe("activity in backups", () => {
  beforeEach(async () => {
    sync("2026-12-01T10:00:00Z", { Hades: 30 });
    sync("2026-12-02T10:00:00Z", { Hades: 90 });
    await request(app)
      .patch(`/api/games/${idOf("Hades")}`)
      .send({ status: "finished" });
  });

  it("restores the history into a fresh library once, however often the file is restored", () => {
    const file = JSON.stringify(exportBackup());
    const before = listActivity();
    expect(before).toHaveLength(2);

    setDbForTests(new Database(":memory:"));
    sync("2026-12-10T10:00:00Z", { Hades: 90 });
    importBackup(parseBackup(file));
    expect(importBackup(parseBackup(file)).activity).toBe(0);
    expect(listActivity()).toEqual(before);
    // Linked back to the game, found again by title.
    const linked = getDb().prepare("SELECT COUNT(*) AS n FROM activity WHERE game_id IS NOT NULL");
    expect(linked.get()).toEqual({ n: 2 });
  });

  it("changes nothing when restored onto the library it came from", () => {
    const summary = importBackup(parseBackup(JSON.stringify(exportBackup())));
    expect(summary.activity).toBe(0);
    expect(summary.recoveryFile).toBeNull();
  });

  it("takes out on undo only the entries that restore added", async () => {
    const file = JSON.stringify(exportBackup());
    setDbForTests(new Database(":memory:"));
    sync("2026-12-10T10:00:00Z", { Hades: 90 });
    const { recoveryFile } = importBackup(parseBackup(file));
    // Recorded after the restore, so the undo must leave it.
    await request(app)
      .patch(`/api/games/${idOf("Hades")}`)
      .send({ progress_pct: 10 });
    importBackup(readRecoveryFile(recoveryFile!));
    expect(entries()).toEqual([expect.objectContaining({ kind: "progress", to_value: "10" })]);
  });

  it("leaves activity out of a CSV backup, which has nowhere to put it", () => {
    const csv = parseBackup("title,status\nHades,finished");
    expect(csv.activity).toBeUndefined();
  });

  it("refuses an entry it can't read", () => {
    const bad = { ...exportBackup(), activity: [{ title: "Hades", key: "k", kind: "naps" }] };
    expect(() => parseBackup(JSON.stringify(bad))).toThrow(/platform|kind/);
  });
});

describe("recording", () => {
  it("knows when it started", () => {
    const { since, entries: n } = activitySummary();
    expect(Date.parse(since!)).not.toBeNaN();
    expect(n).toBe(0);
  });
});
