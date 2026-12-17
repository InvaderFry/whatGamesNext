import { beforeEach, describe, expect, it } from "vitest";
import Database from "better-sqlite3";
import request from "supertest";
import { setDbForTests, getDb } from "../db.js";
import { createApp } from "../app.js";
import { useTempDataDir } from "../test-data-dir.js";

useTempDataDir();

const app = createApp();

type Seed = {
  title: string;
  tags?: string[];
  metacritic?: number;
  ownership?: "owned" | "borrowable" | "borrowed";
  status?: string;
};

function seed(g: Seed) {
  const ownership = g.ownership ?? "owned";
  const shelf = ownership !== "owned";
  getDb()
    .prepare(
      `INSERT INTO games (title, normalized_title, store, platform, ownership, shelf_source,
         metacritic, hltb_main, tags, status, borrowed_at, status_changed_at)
       VALUES (@title, @norm, @store, @platform, @ownership, @source,
         @metacritic, 10, @tags, @status, @borrowed_at, '2026-12-01T00:00:00.000Z')`,
    )
    .run({
      title: g.title,
      norm: g.title.toLowerCase(),
      store: shelf ? "shelf" : "steam",
      platform: shelf ? "wii" : "pc",
      ownership,
      source: shelf ? "pasted" : null,
      metacritic: g.metacritic ?? 80,
      tags: JSON.stringify(g.tags ?? ["Online Co-op"]),
      status: g.status ?? "unplayed",
      borrowed_at: ownership === "borrowed" ? "2026-12-01T00:00:00.000Z" : null,
    });
}

const together = async () => (await request(app).get("/api/recommend/together")).body;
const titles = (body: { results: { game: { title: string } }[] }) =>
  body.results.map((r) => r.game.title);

beforeEach(() => setDbForTests(new Database(":memory:")));

describe("GET /api/recommend/together", () => {
  it("returns every multiplayer candidate, well past the Recommend page, best first", async () => {
    for (let i = 0; i < 40; i++) seed({ title: `Good ${i}`, metacritic: 95 });
    seed({ title: "Weakest shared game", metacritic: 40 });
    const body = await together();
    expect(body.total).toBe(41);
    expect(body.results).toHaveLength(41);
    expect(titles(body).at(-1)).toBe("Weakest shared game");
    // The normal page would have cut it.
    const page = (await request(app).get("/api/recommend?mode=play-next&mood=friends")).body;
    expect(page.results.map((r: { game: { title: string } }) => r.game.title)).not.toContain(
      "Weakest shared game",
    );
  });

  it("includes owned games without multiplayer labels, for a friend's labels to qualify", async () => {
    seed({ title: "Untagged", tags: [] });
    seed({ title: "Solo", tags: ["Single-player"] });
    expect(titles(await together()).sort()).toEqual(["Solo", "Untagged"]);
  });

  it("leaves out a game you corrected to single-player, and flags other corrections", async () => {
    seed({ title: "Marked solo", tags: ["Online Co-op"] });
    seed({ title: "Marked couch", tags: ["Online Co-op"] });
    seed({ title: "Untouched", tags: [] });
    const correct = getDb().prepare("UPDATE games SET play_modes_override = ? WHERE title = ?");
    correct.run("[]", "Marked solo");
    correct.run(JSON.stringify(["Local Co-Op"]), "Marked couch");
    const body = await together();
    const flags = Object.fromEntries(
      body.results.map((r: { game: { title: string; play_modes_corrected: boolean } }) => [
        r.game.title,
        r.game.play_modes_corrected,
      ]),
    );
    expect(flags).toEqual({ "Marked couch": true, Untouched: false });
  });

  it("leaves out unlabelled shelf discs, finished and hidden games", async () => {
    seed({ title: "Plain disc", ownership: "borrowable", tags: ["Platformer"] });
    seed({ title: "Done", status: "finished" });
    seed({ title: "Co-op" });
    getDb()
      .prepare(
        "INSERT INTO games (title, normalized_title, store, hidden, tags) VALUES ('Hidden', 'hidden', 'steam', 1, '[\"Co-op\"]')",
      )
      .run();
    expect(titles(await together())).toEqual(["Co-op"]);
  });

  it("includes every shelf disc, borrowable ones too, for the local list to label", async () => {
    seed({ title: "Owned" });
    seed({ title: "Borrowable", ownership: "borrowable", tags: ["Local Multiplayer"] });
    seed({ title: "Borrowed", ownership: "borrowed", tags: ["Local Multiplayer"] });
    const body = await together();
    expect(titles(body).sort()).toEqual(["Borrowable", "Borrowed", "Owned"]);
    const borrowable = body.results.find(
      (r: { game: { title: string } }) => r.game.title === "Borrowable",
    );
    expect(borrowable.game.ownership).toBe("borrowable");
  });

  it("doesn't repeat that every game plays with friends in its reason", async () => {
    seed({ title: "Co-op" });
    const [first] = (await together()).results;
    expect(first.reason).not.toMatch(/with friends/);
  });
});
