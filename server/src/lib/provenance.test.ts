import { beforeEach, describe, expect, it } from "vitest";
import Database from "better-sqlite3";
import request from "supertest";
import { getDb, setDbForTests, type GameRow } from "../db.js";
import { createApp } from "../app.js";
import { seedDemoData } from "../demo.js";
import { upsertSteamGames } from "./library.js";
import { applyShelfFill, classifyCatalogue, planShelfFill } from "./shelfIgdb.js";
import { importShelfTitles, removeFromShelf } from "./shelf.js";
import { ratedWiiGame } from "./fixtures/igdbConsoleCatalogue.js";
import { recordList, sourcesFor } from "./provenance.js";

beforeEach(() => {
  setDbForTests(new Database(":memory:"));
});

const app = createApp();

function game(title: string): GameRow {
  return getDb().prepare("SELECT * FROM games WHERE title = ?").get(title) as GameRow;
}

function sourceRows(id: number) {
  return getDb().prepare("SELECT * FROM metadata_sources WHERE game_id = ?").all(id);
}

describe("recording sources outside enrichment", () => {
  it("credits Steam with the cover a sync fills, and only when it fills one", () => {
    upsertSteamGames([{ appid: 1145360, name: "Hades", playtime_forever: 0 }]);
    const first = sourcesFor(game("Hades")).cover.sources;
    expect(first).toEqual([
      expect.objectContaining({ source: "steam", matched_by: "steam_appid" }),
    ]);

    getDb().prepare("DELETE FROM metadata_sources").run();
    upsertSteamGames([{ appid: 1145360, name: "Hades", playtime_forever: 10 }]);
    // The cover was already there, so this sync didn't supply it.
    expect(sourcesFor(game("Hades")).cover.sources[0].source).toBe("unknown");
  });

  it("credits IGDB, by its own id, with the ratings and date a shelf fill brings", () => {
    const catalogue = classifyCatalogue([ratedWiiGame(7, "Wii Sports", 80)]);
    applyShelfFill(catalogue, 60, planShelfFill(catalogue, 60).fingerprint);
    const s = sourcesFor(game("Wii Sports"));
    expect(s.igdb_critic.sources).toEqual([
      expect.objectContaining({
        source: "igdb",
        matched_by: "igdb_id",
        matched_name: "Wii Sports",
      }),
    ]);
    expect(s.release_date.sources[0].source).toBe("igdb");
  });

  it("forgets a removed shelf game's sources along with it", () => {
    importShelfTitles("Wii Sports", "wii");
    const id = game("Wii Sports").id;
    getDb()
      .prepare(
        "INSERT INTO metadata_sources (game_id, field, source, answered_at) VALUES (?, 'tags', 'igdb', '2026-01-01')",
      )
      .run(id);
    removeFromShelf(id);
    expect(sourceRows(id)).toEqual([]);
  });

  it("credits the demo library's figures to the demo, not to a real source", () => {
    seedDemoData();
    const hades = sourcesFor(game("Hades"));
    expect(hades.metacritic.sources[0].source).toBe("demo");
    expect(hades.hltb_main.sources[0].source).toBe("demo");
    expect(hades.tags.sources[0].source).toBe("demo");
  });
});

describe("recordList", () => {
  it("doesn't name a source whose entries were all cut by the tag cap", () => {
    getDb()
      .prepare("INSERT INTO games (title, normalized_title, store) VALUES ('X', 'x', 'steam')")
      .run();
    const id = game("X").id;
    const at = "2026-12-01T00:00:00Z";
    recordList(
      id,
      "tags",
      ["a", "b"],
      [
        [{ source: "igdb", at }, ["a", "b"]],
        [{ source: "steam", at }, ["c"]],
      ],
      { replaced: true, hadValue: false },
    );
    expect(sourceRows(id)).toEqual([expect.objectContaining({ source: "igdb" })]);
  });
});

describe("GET /api/games/:id/sources", () => {
  it("lists each field's sources, with values stored before tracking as unknown", async () => {
    getDb()
      .prepare(
        `INSERT INTO games (title, normalized_title, store, metacritic, genres)
         VALUES ('Old', 'old', 'steam', 80, '["RPG"]')`,
      )
      .run();
    const res = await request(app).get(`/api/games/${game("Old").id}/sources`);
    expect(res.status).toBe(200);
    expect(res.body.fields.metacritic).toEqual({
      has_value: true,
      sources: [expect.objectContaining({ source: "unknown", answered_at: null })],
    });
    expect(res.body.fields.hltb_main).toEqual({ has_value: false, sources: [] });
  });

  it("is 404 for a game that doesn't exist", async () => {
    expect((await request(app).get("/api/games/999/sources")).status).toBe(404);
  });
});

describe("POST /api/games/:id/refresh", () => {
  it("is 404 for a game that doesn't exist", async () => {
    expect((await request(app).post("/api/games/999/refresh")).status).toBe(404);
  });
});
