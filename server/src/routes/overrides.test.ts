import { beforeEach, describe, expect, it, vi } from "vitest";
import Database from "better-sqlite3";
import request from "supertest";
import { setDbForTests, getDb } from "../db.js";
import { createApp } from "../app.js";

// Nothing here asks a source; keep the queue from starting if anything tries.
vi.mock("../lib/enrich.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../lib/enrich.js")>()),
  startEnrichment: vi.fn(() => ({ started: true })),
}));

const app = createApp();

function seedHades() {
  getDb()
    .prepare(
      `INSERT INTO games (title, normalized_title, store, hltb_main, genres, tags)
       VALUES ('Hades', 'hades', 'steam', 21, '["Roguelike"]', '["Action", "Co-op"]')`,
    )
    .run();
  return (getDb().prepare("SELECT id FROM games WHERE title = 'Hades'").get() as { id: number }).id;
}

let id: number;
beforeEach(() => {
  setDbForTests(new Database(":memory:"));
  id = seedHades();
});

const correct = (body: unknown, gameId = id) =>
  request(app)
    .patch(`/api/games/${gameId}/overrides`)
    .send(body as object);

describe("PATCH /api/games/:id/overrides", () => {
  it("sets a correction and answers with the game, the provider values and their sources", async () => {
    const res = await correct({ hltb_main: 30, play_modes: [] });

    expect(res.status).toBe(200);
    expect(res.body.game).toMatchObject({
      hltb_main: 30,
      overrides: { hltb_main: 30, play_modes: [] },
      play_modes: [],
    });
    expect(res.body.provider).toMatchObject({ hltb_main: 21, play_modes: ["Co-op"] });
    expect(res.body.fields.hltb_main.sources[0].source).toBe("unknown");
  });

  it("clears a correction with null", async () => {
    await correct({ hltb_main: 30 });
    const res = await correct({ hltb_main: null });
    expect(res.body.game).toMatchObject({ hltb_main: 21, overrides: {} });
  });

  it("says what's wrong with a bad correction, and saves none of the request", async () => {
    for (const [body, message] of [
      [{ hltb_main: "long" }, /hours from 0.1/],
      [{ release_date: "soon" }, /YYYY-MM-DD/],
      [{ play_modes: ["Roguelike"] }, /isn't a play mode/],
      [{ metacritic: 90 }, /can't correct metacritic/],
      [{}, /nothing to correct/],
      [["tags"], /send an object/],
    ] as const) {
      const res = await correct(body);
      expect(res.status, JSON.stringify(body)).toBe(400);
      expect(res.body.error).toMatch(message);
    }
    expect((await correct({ hltb_main: 30, tags: "x" })).status).toBe(400);
    const game = await request(app).get(`/api/games/${id}/sources`);
    expect(game.body.game.overrides).toEqual({});
  });

  it("answers 404 for a game that isn't there", async () => {
    expect((await correct({ hltb_main: 30 }, 999)).status).toBe(404);
  });
});

describe("a correction across the app", () => {
  it("shows in the Library list and its filters", async () => {
    await correct({ tags: ["Action", "Online Co-op"] });
    const res = await request(app).get("/api/games?tag=Online%20Co-op");
    expect(res.body.games.map((g: { title: string }) => g.title)).toEqual(["Hades"]);
    expect(res.body.games[0]).toMatchObject({
      tags: ["Action", "Online Co-op"],
      play_modes: ["Online Co-op"],
    });
  });

  it("reaches the Friends file, so a friend's co-op filter sees it", async () => {
    await correct({ play_modes: ["Local Co-op"] });
    const res = await request(app).get("/api/library-export?format=json&comparison=1");
    expect(res.body.games[0].tags).toEqual(["Local Co-op"]);
  });

  it("puts the corrected length into the backlog figures", async () => {
    await correct({ hltb_main: 50 });
    const res = await request(app).get("/api/stats");
    expect(res.body.backlog).toMatchObject({ knownHours: 50 });
  });
});
