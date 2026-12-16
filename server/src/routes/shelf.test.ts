import { beforeEach, describe, expect, it, vi } from "vitest";
import Database from "better-sqlite3";
import request from "supertest";
import { setDbForTests, getDb, type GameRow } from "../db.js";
import { createApp } from "../app.js";
import { useTempDataDir } from "../test-data-dir.js";

useTempDataDir();

vi.mock("../sources/steam.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../sources/steam.js")>();
  return {
    ...actual,
    fetchRecentlyPlayed: vi.fn(async () => []),
    fetchOwnedGames: vi.fn(async () => [
      { appid: 2050650, name: "Resident Evil 4", playtime_forever: 600 },
    ]),
  };
});
vi.mock("../lib/enrich.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../lib/enrich.js")>();
  return { ...actual, startEnrichment: vi.fn(() => ({ started: true })) };
});

const app = createApp();

beforeEach(() => {
  setDbForTests(new Database(":memory:"));
});

const paste = (text: string, platform = "wii", keepConsole?: string[]) =>
  request(app).post("/api/shelf/import").send({ text, platform, keepConsole });

const row = (title: string, platform = "wii") =>
  getDb()
    .prepare("SELECT * FROM games WHERE title = ? AND platform = ?")
    .get(title, platform) as GameRow;

const titles = (games: { title: string }[]) => games.map((g) => g.title).sort();

/** A game you own on Steam, rated so every recommend mode has something to rank. */
function ownGame(title: string, extra = "") {
  getDb()
    .prepare(
      `INSERT INTO games (title, normalized_title, store, metacritic, hltb_main ${extra ? ", status" : ""})
       VALUES (?, ?, 'steam', 85, 10 ${extra ? ", ?" : ""})`,
    )
    .run(title, title.toLowerCase(), ...(extra ? [extra] : []));
}

describe("pasting titles onto the borrowed shelf", () => {
  it("adds them as borrowable console games, and a repeat paste adds nothing", async () => {
    const first = await paste("Super Mario Galaxy\nMetroid Prime 3: Corruption\n");
    expect(first.status).toBe(200);
    expect(first.body).toMatchObject({ added: 2, skipped: 0 });
    expect(row("Super Mario Galaxy")).toMatchObject({
      store: "shelf",
      platform: "wii",
      ownership: "borrowable",
      shelf_source: "pasted",
      status: "unplayed",
      enrich_status: "pending",
    });

    const again = await paste("Super Mario Galaxy\nMetroid Prime 3: Corruption\n");
    expect(again.body).toMatchObject({ added: 0, skipped: 2 });
    expect((getDb().prepare("SELECT COUNT(*) AS n FROM games").get() as { n: number }).n).toBe(2);
  });

  it("previews before writing: what's new, already there, removed, and owned on PC", async () => {
    ownGame("Resident Evil 4");
    await paste("Super Mario Galaxy\nWii Music");
    await request(app)
      .delete(`/api/shelf/games/${row("Wii Music").id}`)
      .expect(200);

    const preview = await request(app).post("/api/shelf/preview").send({
      text: "Super Mario Galaxy\nWii Music\nResident Evil 4\nZack & Wiki",
      platform: "wii",
    });
    expect(preview.body).toEqual({
      platform: "wii",
      add: ["Zack & Wiki"],
      onShelf: ["Super Mario Galaxy"],
      removed: ["Wii Music"],
      ownedOnPc: [{ title: "Resident Evil 4", owned: "Resident Evil 4" }],
    });
    // Nothing was written by the preview.
    expect(row("Zack & Wiki")).toBeUndefined();
  });

  it("skips a game you own on PC unless you ask to keep the console version too", async () => {
    ownGame("Resident Evil 4");
    expect((await paste("Resident Evil 4")).body).toMatchObject({ added: 0, skipped: 1 });
    expect(row("Resident Evil 4")).toBeUndefined();

    const kept = await paste("Resident Evil 4", "wii", ["Resident Evil 4"]);
    expect(kept.body).toMatchObject({ added: 1, keptAlongsidePc: 1 });
    expect(row("Resident Evil 4")).toMatchObject({ ownership: "borrowable" });
    expect(row("Resident Evil 4", "pc")).toMatchObject({ ownership: "owned", store: "steam" });
  });

  it("treats the same title on the other console as a different disc", async () => {
    await paste("The Legend of Zelda: Twilight Princess", "gamecube");
    expect((await paste("The Legend of Zelda: Twilight Princess", "wii")).body.added).toBe(1);
  });

  it("refuses a paste without a console", async () => {
    const res = await request(app)
      .post("/api/shelf/import")
      .send({ text: "Hades", platform: "pc" });
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/wii or gamecube/);
  });

  it("never lets a Steam sync fold your Steam game into a shelf disc with the same title", async () => {
    await paste("Resident Evil 4");
    await request(app).post("/api/sync/steam").expect(200);
    expect(row("Resident Evil 4")).toMatchObject({ steam_appid: null, playtime_minutes: 0 });
    expect(row("Resident Evil 4", "pc")).toMatchObject({
      steam_appid: 2050650,
      store: "steam",
      ownership: "owned",
    });
  });
});

describe("borrowing and returning", () => {
  it("borrows without starting, and keeps progress through a return and a second borrow", async () => {
    await paste("Super Mario Galaxy");
    const id = row("Super Mario Galaxy").id;

    const borrowed = await request(app).post(`/api/games/${id}/borrow`).expect(200);
    expect(borrowed.body).toMatchObject({ ownership: "borrowed", status: "unplayed" });
    expect(borrowed.body.borrowed_at).toEqual(expect.any(String));

    await request(app)
      .patch(`/api/games/${id}`)
      .send({ status: "playing", progress_pct: 40, notes: "world 3" });
    expect(titles((await request(app).get("/api/continue")).body.games)).toEqual([
      "Super Mario Galaxy",
    ]);

    // Handed back unfinished: still Playing, but not something to continue tonight.
    const back = await request(app).post(`/api/games/${id}/return`).expect(200);
    expect(back.body).toMatchObject({
      ownership: "borrowable",
      borrowed_at: null,
      status: "playing",
      progress_pct: 40,
      notes: "world 3",
    });
    expect((await request(app).get("/api/continue")).body.games).toEqual([]);

    await request(app).post(`/api/games/${id}/borrow`).expect(200);
    expect((await request(app).get("/api/continue")).body.games[0]).toMatchObject({
      title: "Super Mario Galaxy",
      progress_pct: 40,
    });
  });

  it("groups every borrowed disc on Continue playing, whatever its status", async () => {
    await paste("Super Mario Galaxy\nWii Sports\nOkami\nZack & Wiki");
    const id = (t: string) => row(t).id;
    for (const t of ["Super Mario Galaxy", "Wii Sports", "Okami"]) {
      await request(app)
        .post(`/api/games/${id(t)}/borrow`)
        .expect(200);
    }
    await request(app)
      .patch(`/api/games/${id("Super Mario Galaxy")}`)
      .send({ status: "playing" });
    await request(app)
      .patch(`/api/games/${id("Okami")}`)
      .send({ status: "finished" });
    ownGame("Hades", "playing");

    const games = (await request(app).get("/api/continue")).body.games as {
      title: string;
      activity: string;
    }[];
    // Playing first, then not started, then ready to go back. The borrowed
    // game you're playing is here once, not in In progress as well.
    expect(games.filter((g) => g.activity === "borrowed").map((g) => g.title)).toEqual([
      "Super Mario Galaxy",
      "Wii Sports",
      "Okami",
    ]);
    expect(games.filter((g) => g.activity !== "borrowed").map((g) => g.title)).toEqual(["Hades"]);
    // Still on the friend's shelf: nothing to continue.
    expect(games.map((g) => g.title)).not.toContain("Zack & Wiki");
  });

  it("puts the disc you've had longest first among those not started", async () => {
    await paste("Super Mario Galaxy\nWii Sports");
    for (const t of ["Super Mario Galaxy", "Wii Sports"]) {
      await request(app)
        .post(`/api/games/${row(t).id}/borrow`)
        .expect(200);
    }
    getDb()
      .prepare("UPDATE games SET borrowed_at = ? WHERE title = ?")
      .run("2026-10-01T00:00:00.000Z", "Wii Sports");

    const games = (await request(app).get("/api/continue")).body.games as { title: string }[];
    expect(games.map((g) => g.title)).toEqual(["Wii Sports", "Super Mario Galaxy"]);
  });

  it("marks a list of shelf discs as borrowed at once, skipping any already here", async () => {
    await paste("Super Mario Galaxy\nWii Sports");
    ownGame("Hades");
    const galaxy = row("Super Mario Galaxy").id;
    const sports = row("Wii Sports").id;
    await request(app).post(`/api/games/${sports}/borrow`).expect(200);
    const before = row("Wii Sports").borrowed_at;

    const res = await request(app)
      .post("/api/shelf/borrow")
      .send({ ids: [galaxy, sports] })
      .expect(200);
    expect(res.body).toMatchObject({ newlyBorrowed: 1, borrowable: 0, borrowed: 2 });
    expect(row("Super Mario Galaxy")).toMatchObject({ ownership: "borrowed", was_borrowed: 1 });
    expect(row("Wii Sports").borrowed_at).toBe(before);
  });

  it("borrows nothing when the list names a game that isn't on the shelf", async () => {
    await paste("Super Mario Galaxy");
    ownGame("Hades");
    const hades = getDb().prepare("SELECT id FROM games WHERE title = 'Hades'").get() as {
      id: number;
    };
    const res = await request(app)
      .post("/api/shelf/borrow")
      .send({ ids: [row("Super Mario Galaxy").id, hades.id] });
    expect(res.status).toBe(400);
    expect(row("Super Mario Galaxy").ownership).toBe("borrowable");
    expect((await request(app).post("/api/shelf/borrow").send({ ids: "1" })).status).toBe(400);
  });

  it("borrows nothing, with a 404, when the list names a game that doesn't exist", async () => {
    await paste("Super Mario Galaxy");
    const res = await request(app)
      .post("/api/shelf/borrow")
      .send({ ids: [row("Super Mario Galaxy").id, 9999] });
    expect(res.status).toBe(404);
    expect(row("Super Mario Galaxy").ownership).toBe("borrowable");
  });

  it("counts a disc named twice in the list once", async () => {
    await paste("Super Mario Galaxy");
    const galaxy = row("Super Mario Galaxy").id;
    const res = await request(app)
      .post("/api/shelf/borrow")
      .send({ ids: [galaxy, galaxy] })
      .expect(200);
    expect(res.body).toMatchObject({ newlyBorrowed: 1, borrowable: 0, borrowed: 1 });
  });

  it("keeps a finished game's history when it goes back", async () => {
    await paste("Metroid Prime", "gamecube");
    const id = row("Metroid Prime", "gamecube").id;
    await request(app).post(`/api/games/${id}/borrow`);
    await request(app).patch(`/api/games/${id}`).send({ status: "finished", personal_rating: 10 });
    await request(app).post(`/api/games/${id}/return`).expect(200);
    expect(row("Metroid Prime", "gamecube")).toMatchObject({
      status: "finished",
      personal_rating: 10,
      ownership: "borrowable",
    });
    expect(row("Metroid Prime", "gamecube").finished_at).not.toBeNull();
  });

  it("refuses to borrow a game that isn't on the shelf", async () => {
    ownGame("Hades");
    const res = await request(app).post("/api/games/1/borrow");
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/isn't on the borrowed shelf/);
    expect((await request(app).post("/api/games/99/borrow")).status).toBe(404);
  });
});

describe("removing from the shelf", () => {
  it("remembers a pasted game with no IGDB id, and can put it back", async () => {
    await paste("Wii Music");
    const removed = await request(app).delete(`/api/shelf/games/${row("Wii Music").id}`);
    expect(removed.body).toMatchObject({ borrowable: 0, removed: 1 });
    expect(removed.body.removedGames).toMatchObject([{ title: "Wii Music", platform: "wii" }]);
    expect(row("Wii Music")).toBeUndefined();
    expect((await paste("Wii Music")).body.added).toBe(0);

    const restored = await request(app)
      .post(`/api/shelf/removed/${removed.body.removedGames[0].id}/restore`)
      .expect(200);
    expect(restored.body).toMatchObject({
      game: { title: "Wii Music", ownership: "borrowable", platform: "wii" },
      removed: 0,
      borrowable: 1,
    });
  });

  it("closes the gap a removed game leaves in the shortlist, so the rest still reorder", async () => {
    ownGame("Hades");
    await paste("Wii Music");
    ownGame("Celeste");
    for (const g of [row("Hades", "pc"), row("Wii Music"), row("Celeste", "pc")]) {
      await request(app).post(`/api/queue/${g.id}`).expect(200);
    }
    await request(app)
      .delete(`/api/shelf/games/${row("Wii Music").id}`)
      .expect(200);

    await request(app)
      .post(`/api/queue/${row("Celeste", "pc").id}/move`)
      .send({ direction: "up" })
      .expect(200);
    expect(
      getDb()
        .prepare("SELECT title FROM games WHERE queue_position IS NOT NULL ORDER BY queue_position")
        .pluck()
        .all(),
    ).toEqual(["Celeste", "Hades"]);
  });

  it("only removes shelf games", async () => {
    ownGame("Hades");
    expect((await request(app).delete("/api/shelf/games/1")).status).toBe(400);
  });
});

describe("shelf games everywhere else", () => {
  beforeEach(async () => {
    ownGame("Hades");
    await paste("Super Mario Galaxy\nWii Sports");
    await request(app).post(`/api/games/${row("Wii Sports").id}/borrow`);
  });

  it("keeps borrowable games out of recommendations until the switch is on", async () => {
    const off = await request(app).get("/api/recommend?mode=play-next");
    expect(titles(off.body.results.map((r: { game: GameRow }) => r.game))).toEqual([
      "Hades",
      "Wii Sports",
    ]);
    const on = await request(app).get("/api/recommend?mode=play-next&shelf=1");
    expect(titles(on.body.results.map((r: { game: GameRow }) => r.game))).toEqual([
      "Hades",
      "Super Mario Galaxy",
      "Wii Sports",
    ]);
  });

  it("filters recommendations to Wii + GameCube", async () => {
    const res = await request(app).get("/api/recommend?mode=play-next&platform=console&shelf=1");
    expect(titles(res.body.results.map((r: { game: GameRow }) => r.game))).toEqual([
      "Super Mario Galaxy",
      "Wii Sports",
    ]);
  });

  it("filters the Library by platform and availability", async () => {
    const list = async (q: string) =>
      titles((await request(app).get(`/api/games?${q}`)).body.games);
    expect(await list("")).toEqual(["Hades", "Super Mario Galaxy", "Wii Sports"]);
    expect(await list("availability=mine")).toEqual(["Hades", "Wii Sports"]);
    expect(await list("availability=borrowable")).toEqual(["Super Mario Galaxy"]);
    expect(await list("availability=borrowed")).toEqual(["Wii Sports"]);
    expect(await list("availability=owned")).toEqual(["Hades"]);
    expect(await list("platform=pc")).toEqual(["Hades"]);
    expect(await list("platform=console&availability=mine")).toEqual(["Wii Sports"]);
    // A stale bookmark still lists games.
    expect(await list("availability=bogus")).toHaveLength(3);
  });

  it("leaves borrowable games out of backlog stats", async () => {
    const stats = (await request(app).get("/api/stats")).body;
    expect(stats.statusCounts.unplayed).toBe(2);
    expect(stats.backlog.games).toBe(2);
  });

  it("leaves every shelf game out of a library export", async () => {
    const res = await request(app).get("/api/library-export?format=json");
    expect(res.status).toBe(200);
    expect(titles(res.body.games)).toEqual(["Hades"]);
  });

  it("counts the shelf on its own in the sync status", async () => {
    const status = (await request(app).get("/api/sync/status")).body.library;
    expect(status).toMatchObject({ total: 3, shelf: 2, steam: 1 });
  });
});
