import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import Database from "better-sqlite3";
import request from "supertest";
import { setDbForTests, getDb } from "../db.js";
import { createApp } from "../app.js";
import type { PresetConfig } from "../lib/presets.js";
import { useTempDataDir } from "../test-data-dir.js";
import { RESTORE_LIMIT_MB } from "../lib/backup.js";

// Restores write recovery files; keep them out of the real data/ however
// Vitest was started.
useTempDataDir();

vi.mock("../sources/steam.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../sources/steam.js")>();
  return {
    ...actual,
    fetchRecentlyPlayed: vi.fn(async () => []),
    fetchOwnedGames: vi.fn(async () => [
      { appid: 620, name: "Portal 2", playtime_forever: 30 },
      { appid: 570, name: "Dota 2", playtime_forever: 5000 },
    ]),
  };
});

// The refresh/retry routes kick off the background enrichment queue. Stub just
// the queue so route tests never hit the network or leak a still-running job
// into the next test — the queue itself is covered in lib/enrich.test.ts.
vi.mock("../lib/enrich.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../lib/enrich.js")>();
  return {
    ...actual,
    startEnrichment: vi.fn(() => ({ started: true })),
    refreshInFlight: vi.fn(() => false),
  };
});

const app = createApp();

interface SeedGame {
  title: string;
  store?: string;
  status?: string;
  hidden?: number;
  metacritic?: number | null;
  hltb_main?: number | null;
  difficulty?: number | null;
  genres?: string[];
  tags?: string[];
  playtime_minutes?: number;
  release_date?: string | null;
}

function seed(games: SeedGame[]) {
  const insert = getDb().prepare(`
    INSERT INTO games (title, normalized_title, store, status, hidden, metacritic,
      hltb_main, difficulty, genres, tags, playtime_minutes, release_date)
    VALUES (@title, @norm, @store, @status, @hidden, @metacritic,
      @hltb_main, @difficulty, @genres, @tags, @playtime_minutes, @release_date)
  `);
  for (const g of games) {
    insert.run({
      title: g.title,
      norm: g.title.toLowerCase(),
      store: g.store ?? "steam",
      status: g.status ?? "unplayed",
      hidden: g.hidden ?? 0,
      metacritic: g.metacritic ?? null,
      hltb_main: g.hltb_main ?? null,
      difficulty: g.difficulty ?? null,
      genres: JSON.stringify(g.genres ?? []),
      tags: JSON.stringify(g.tags ?? []),
      playtime_minutes: g.playtime_minutes ?? 0,
      release_date: g.release_date ?? null,
    });
  }
}

beforeEach(() => {
  setDbForTests(new Database(":memory:"));
});

describe("GET /api/health", () => {
  it("responds ok", async () => {
    const res = await request(app).get("/api/health");
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ ok: true });
  });
});

describe("GET /api/games", () => {
  it("lists games with parsed genres and effective fields", async () => {
    seed([{ title: "Hades", metacritic: 93, genres: ["Action"], tags: ["Roguelike"] }]);
    const res = await request(app).get("/api/games");
    expect(res.status).toBe(200);
    expect(res.body.count).toBe(1);
    const g = res.body.games[0];
    expect(g.genres).toEqual(["Action"]);
    expect(g.hidden).toBe(false);
    expect(g.effective_rating).not.toBeNull();
  });

  it("excludes hidden games unless includeHidden=1", async () => {
    seed([{ title: "Visible" }, { title: "Secret", hidden: 1 }]);
    const normal = await request(app).get("/api/games");
    expect(normal.body.games.map((g: { title: string }) => g.title)).toEqual(["Visible"]);
    const all = await request(app).get("/api/games?includeHidden=1");
    expect(all.body.count).toBe(2);
  });

  it("ignores a filter it can't read instead of applying it", async () => {
    // A hand-edited URL shouldn't quietly drop the games with no known length.
    seed([{ title: "Known", hltb_main: 12 }, { title: "Unknown" }]);
    for (const q of ["maxLength=Infinity", "maxLength=-Infinity", "maxLength=abc", "minRating="]) {
      expect((await request(app).get(`/api/games?${q}`)).body.count).toBe(2);
    }
  });

  it("clamps a filter that runs off the end of its scale", async () => {
    seed([
      { title: "Easy", difficulty: 2 },
      { title: "Hard", difficulty: 5 },
    ]);
    const res = await request(app).get("/api/games?maxDifficulty=99");
    expect(res.body.count).toBe(2);
    expect((await request(app).get("/api/games?maxDifficulty=-5")).body.count).toBe(0);
  });

  it("filters by status, genre, and search", async () => {
    seed([
      { title: "Celeste", status: "finished", genres: ["Platformer"] },
      { title: "Hollow Knight", status: "unplayed", genres: ["Metroidvania"] },
    ]);
    const byStatus = await request(app).get("/api/games?status=finished");
    expect(byStatus.body.games[0].title).toBe("Celeste");
    const byGenre = await request(app).get("/api/games?genre=metroidvania");
    expect(byGenre.body.games[0].title).toBe("Hollow Knight");
    const bySearch = await request(app).get("/api/games?search=hollow");
    expect(bySearch.body.games[0].title).toBe("Hollow Knight");
  });

  it("paginates with limit/offset while count reports the total", async () => {
    seed(Array.from({ length: 5 }, (_, i) => ({ title: `Game ${i}`, metacritic: 70 + i })));
    const res = await request(app).get("/api/games?sort=metacritic&limit=2&offset=1");
    expect(res.body.count).toBe(5);
    expect(res.body.games.map((g: { title: string }) => g.title)).toEqual(["Game 3", "Game 2"]);
  });

  it("searches for a literal % rather than treating it as a wildcard", async () => {
    seed([{ title: "100% Orange Juice" }, { title: "Portal 2" }, { title: "Hollow Knight" }]);
    const res = await request(app).get("/api/games?search=%25");
    expect(res.body.games.map((g: { title: string }) => g.title)).toEqual(["100% Orange Juice"]);
  });

  it("searches for a literal _ rather than matching any character", async () => {
    seed([{ title: "100% Orange Juice" }, { title: "Portal 2" }, { title: "Hollow Knight" }]);
    // Unescaped, "_" is "any one character" and matches all three.
    const res = await request(app).get("/api/games?search=_");
    expect(res.body.games).toEqual([]);
  });

  it("keeps matching an ordinary search term case-insensitively", async () => {
    seed([{ title: "Portal 2" }, { title: "Hollow Knight" }]);
    const res = await request(app).get("/api/games?search=PORTAL");
    expect(res.body.games.map((g: { title: string }) => g.title)).toEqual(["Portal 2"]);
  });

  it("clamps a huge page size so one request can't serialize the library", async () => {
    seed(Array.from({ length: 210 }, (_, i) => ({ title: `Game ${i}` })));
    const res = await request(app).get("/api/games?limit=99999");
    expect(res.body.games).toHaveLength(200);
    expect(res.body.count).toBe(210);
  });

  it("still returns the whole library when no limit is asked for", async () => {
    seed(Array.from({ length: 210 }, (_, i) => ({ title: `Game ${i}` })));
    const res = await request(app).get("/api/games");
    expect(res.body.games).toHaveLength(210);
  });

  it("sorts by metacritic descending with nulls last", async () => {
    seed([
      { title: "Unrated" },
      { title: "Good", metacritic: 80 },
      { title: "Great", metacritic: 95 },
    ]);
    const res = await request(app).get("/api/games?sort=metacritic");
    expect(res.body.games.map((g: { title: string }) => g.title)).toEqual([
      "Great",
      "Good",
      "Unrated",
    ]);
  });
});

describe("GET /api/games/facets", () => {
  it("returns sorted genres and only tags used 3+ times", async () => {
    seed([
      { title: "A", genres: ["RPG"], tags: ["Indie"] },
      { title: "B", genres: ["Action"], tags: ["Indie"] },
      { title: "C", genres: ["Action"], tags: ["Indie", "Rare"] },
    ]);
    const res = await request(app).get("/api/games/facets");
    expect(res.body.genres).toEqual(["Action", "RPG"]);
    expect(res.body.tags).toEqual(["Indie"]);
  });
});

describe("PATCH /api/games/:id", () => {
  describe("finish date", () => {
    const patch = (body: object) => request(app).patch("/api/games/1").send(body);
    const finishedAt = () =>
      (
        getDb().prepare("SELECT finished_at FROM games WHERE id = 1").get() as {
          finished_at: string | null;
        }
      ).finished_at;

    it("lets a finished game's date be set to when it actually happened", async () => {
      seed([{ title: "Old Favourite", status: "finished" }]);
      const res = await patch({ finished_at: "2019-05-01" });
      expect(res.status).toBe(200);
      expect(res.body.finished_at).toBe("2019-05-01");

      // And the Stats page files it under the right year.
      const stats = await request(app).get("/api/stats");
      expect(stats.body.finishedByYear).toEqual([{ year: "2019", n: 1 }]);
    });

    it("takes the date along with marking a game finished, instead of today", async () => {
      seed([{ title: "Finished Years Ago" }]);
      await patch({ status: "finished", finished_at: "2015-11-10" });
      expect(finishedAt()).toBe("2015-11-10");
    });

    it("can clear a date that isn't known", async () => {
      seed([{ title: "Can't Remember", status: "finished" }]);
      await patch({ finished_at: "2019-05-01" });
      const res = await patch({ finished_at: null });
      expect(res.status).toBe(200);
      expect(finishedAt()).toBeNull();
    });

    it("refuses a date on a game that isn't finished", async () => {
      seed([{ title: "Still Playing", status: "playing" }]);
      expect((await patch({ finished_at: "2019-05-01" })).status).toBe(400);
      expect(finishedAt()).toBeNull();
    });

    it("refuses dates that aren't real, are in the future, or aren't dates at all", async () => {
      seed([{ title: "Done", status: "finished" }]);
      const tomorrowPlusOne = new Date(Date.now() + 2 * 86_400_000).toISOString().slice(0, 10);
      for (const bad of [
        "2019-02-30",
        "2019-5-1",
        "yesterday",
        20190501,
        tomorrowPlusOne,
        "1969-12-31",
      ]) {
        expect((await patch({ finished_at: bad })).status, String(bad)).toBe(400);
      }
      expect(finishedAt()).toBeNull();
    });
  });

  it("updates status and returns the updated game", async () => {
    seed([{ title: "Hades" }]);
    const res = await request(app).patch("/api/games/1").send({ status: "playing" });
    expect(res.status).toBe(200);
    expect(res.body.status).toBe("playing");
  });

  it("rejects invalid status and difficulty_override", async () => {
    seed([{ title: "Hades" }]);
    expect((await request(app).patch("/api/games/1").send({ status: "nope" })).status).toBe(400);
    expect((await request(app).patch("/api/games/1").send({ difficulty_override: 9 })).status).toBe(
      400,
    );
    expect((await request(app).patch("/api/games/1").send({})).status).toBe(400);
  });

  it("404s for a missing game", async () => {
    const res = await request(app).patch("/api/games/999").send({ status: "playing" });
    expect(res.status).toBe(404);
  });

  it("clears difficulty_override with null", async () => {
    seed([{ title: "Hades", difficulty: 3 }]);
    await request(app).patch("/api/games/1").send({ difficulty_override: 5 });
    const cleared = await request(app).patch("/api/games/1").send({ difficulty_override: null });
    expect(cleared.status).toBe(200);
    expect(cleared.body.difficulty_override).toBeNull();
    expect(cleared.body.effective_difficulty).toBe(3);
  });

  it('takes only a real boolean for hidden, so "false" can\'t hide a game', async () => {
    seed([{ title: "Hades" }]);
    for (const hidden of ["false", 0, 1, null]) {
      expect((await request(app).patch("/api/games/1").send({ hidden })).status).toBe(400);
    }
    expect((await request(app).get("/api/games")).body.count).toBe(1);
    expect((await request(app).patch("/api/games/1").send({ hidden: true })).body.hidden).toBe(
      true,
    );
  });
});

describe("recommendation feedback", () => {
  const id = () =>
    (getDb().prepare("SELECT id FROM games WHERE title = 'Hades'").get() as { id: number }).id;
  const row = () =>
    getDb()
      .prepare("SELECT snoozed_until, never_recommend, taste_feedback FROM games WHERE id = ?")
      .get(id()) as {
      snoozed_until: string | null;
      never_recommend: number;
      taste_feedback: number;
    };

  beforeEach(() => {
    seed([
      { title: "Hades", metacritic: 93 },
      { title: "Celeste", metacritic: 92 },
    ]);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("snoozes a game until 4am for Not tonight, and returns when", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(2026, 11, 13, 21, 30));
    const res = await request(app).patch(`/api/games/${id()}`).send({ snooze: "tonight" });
    expect(res.status).toBe(200);
    expect(res.body.snoozed_until).toBe(new Date(2026, 11, 14, 4).toISOString());
  });

  it("snoozes for a week, a month or three months", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(2026, 11, 13, 21, 30));
    const until = async (snooze: string) =>
      (await request(app).patch(`/api/games/${id()}`).send({ snooze })).body.snoozed_until;
    expect(await until("week")).toBe(new Date(2026, 11, 20, 21, 30).toISOString());
    expect(await until("month")).toBe(new Date(2027, 0, 12, 21, 30).toISOString());
    expect(await until("quarter")).toBe(new Date(2027, 2, 13, 21, 30).toISOString());
  });

  it("clears a snooze with null", async () => {
    await request(app).patch(`/api/games/${id()}`).send({ snooze: "week" });
    const res = await request(app).patch(`/api/games/${id()}`).send({ snooze: null });
    expect(res.body.snoozed_until).toBeNull();
  });

  it("refuses a snooze period it doesn't offer", async () => {
    const res = await request(app).patch(`/api/games/${id()}`).send({ snooze: "forever" });
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/tonight, week, month, quarter/);
    expect(row().snoozed_until).toBeNull();
  });

  it("takes only a real boolean for never_recommend", async () => {
    const bad = await request(app).patch(`/api/games/${id()}`).send({ never_recommend: "false" });
    expect(bad.status).toBe(400);
    const res = await request(app).patch(`/api/games/${id()}`).send({ never_recommend: true });
    expect(res.body.never_recommend).toBe(true);
    // Unlike Hide, the game stays in the Library.
    const library = await request(app).get("/api/games");
    expect(library.body.games.map((g: { title: string }) => g.title)).toContain("Hades");
  });

  it("stores More like this and Less like this, and clears them", async () => {
    const more = await request(app).patch(`/api/games/${id()}`).send({ taste_feedback: "more" });
    expect(more.body.taste_feedback).toBe("more");
    expect(row().taste_feedback).toBe(1);
    const less = await request(app).patch(`/api/games/${id()}`).send({ taste_feedback: "less" });
    expect(less.body.taste_feedback).toBe("less");
    expect(row().taste_feedback).toBe(-1);
    const cleared = await request(app).patch(`/api/games/${id()}`).send({ taste_feedback: null });
    expect(cleared.body.taste_feedback).toBeNull();
    const bad = await request(app).patch(`/api/games/${id()}`).send({ taste_feedback: 1 });
    expect(bad.status).toBe(400);
  });

  it("keeps a snoozed or never-recommended game out of the recommendations", async () => {
    await request(app).patch(`/api/games/${id()}`).send({ snooze: "tonight" });
    const res = await request(app).get("/api/recommend?mode=play-next");
    expect(res.body.results.map((r: { game: { title: string } }) => r.game.title)).toEqual([
      "Celeste",
    ]);
    // Said, so the page can tell you where the missing game went.
    expect(res.body.setAside).toBe(1);
  });

  it("lists set-aside games in the Library on request", async () => {
    await request(app).patch(`/api/games/${id()}`).send({ never_recommend: true });
    const res = await request(app).get("/api/games?setAside=1");
    expect(res.body.games.map((g: { title: string }) => g.title)).toEqual(["Hades"]);
    expect(res.body.count).toBe(1);
  });

  it("leaves a lapsed snooze out of the set-aside list", async () => {
    getDb()
      .prepare("UPDATE games SET snoozed_until = ? WHERE id = ?")
      .run(new Date(Date.now() - 60_000).toISOString(), id());
    const res = await request(app).get("/api/games?setAside=1");
    expect(res.body.games).toEqual([]);
    const recs = await request(app).get("/api/recommend?mode=play-next");
    expect(recs.body.setAside).toBe(0);
    expect(recs.body.results).toHaveLength(2);
  });

  it("feeds More like this into the taste model", async () => {
    getDb().exec("DELETE FROM games");
    seed([
      { title: "Liked RPG", genres: ["RPG"] },
      { title: "Disliked Shooter", genres: ["Shooter"] },
      { title: "Other RPG", genres: ["RPG"] },
      { title: "Other Shooter", genres: ["Shooter"] },
    ]);
    const idOf = (t: string) =>
      (getDb().prepare("SELECT id FROM games WHERE title = ?").get(t) as { id: number }).id;
    await request(app)
      .patch(`/api/games/${idOf("Liked RPG")}`)
      .send({ taste_feedback: "more" });
    await request(app)
      .patch(`/api/games/${idOf("Disliked Shooter")}`)
      .send({ taste_feedback: "less" });
    const res = await request(app).get("/api/recommend?mode=play-next");
    const order = res.body.results.map((r: { game: { title: string } }) => r.game.title);
    expect(order.indexOf("Other RPG")).toBeLessThan(order.indexOf("Other Shooter"));
  });
});

describe("GET /api/recommend", () => {
  it("rejects unknown modes", async () => {
    const res = await request(app).get("/api/recommend?mode=bogus");
    expect(res.status).toBe(400);
  });

  it("returns scored results for play-next", async () => {
    seed([
      { title: "Great Unplayed", metacritic: 92, hltb_main: 10 },
      { title: "Done", metacritic: 95, status: "finished" },
    ]);
    const res = await request(app).get("/api/recommend?mode=play-next&budget=20");
    expect(res.status).toBe(200);
    expect(res.body.mode).toBe("play-next");
    expect(res.body.count).toBeGreaterThan(0);
    const top = res.body.results[0];
    expect(top.game.title).toBe("Great Unplayed");
    expect(typeof top.score).toBe("number");
    expect(typeof top.reason).toBe("string");
  });

  it("respects the limit parameter", async () => {
    seed(
      Array.from({ length: 5 }, (_, i) => ({
        title: `Game ${i}`,
        metacritic: 80 + i,
        hltb_main: 10,
      })),
    );
    const res = await request(app).get("/api/recommend?limit=2");
    expect(res.body.count).toBe(2);
    // `total` is pre-slice, so the UI can report how many games matched.
    expect(res.body.total).toBe(5);
  });

  it("leaves games of unknown difficulty out of a maxDifficulty filter", async () => {
    seed([
      { title: "Known Easy", metacritic: 90, hltb_main: 10, difficulty: 2 },
      { title: "Unknown", metacritic: 90, hltb_main: 10, difficulty: null },
    ]);
    // Consistent with how a null rating is treated: asked for "this hard or
    // easier", a game we can't place doesn't qualify.
    const res = await request(app).get("/api/recommend?maxDifficulty=3");
    expect(res.body.results.map((r: { game: { title: string } }) => r.game.title)).toEqual([
      "Known Easy",
    ]);
  });

  it("applies the genre filter before scoring", async () => {
    seed([
      { title: "Actioner", metacritic: 90, hltb_main: 10, genres: ["Action"] },
      { title: "Puzzler", metacritic: 90, hltb_main: 10, genres: ["Puzzle"] },
    ]);
    const res = await request(app).get("/api/recommend?genre=action");
    expect(res.body.total).toBe(1);
    expect(res.body.results[0].game.title).toBe("Actioner");
  });

  it("reorders results when the weights change", async () => {
    seed([
      { title: "Old Great", metacritic: 95, hltb_main: 10, release_date: "2005-01-01" },
      { title: "New Good", metacritic: 78, hltb_main: 10, release_date: "2024-01-01" },
    ]);
    const byRating = await request(app).get("/api/recommend?w_rating=2&w_recency=0");
    expect(byRating.body.results[0].game.title).toBe("Old Great");

    const byRecency = await request(app).get("/api/recommend?w_rating=0&w_recency=2");
    expect(byRecency.body.results[0].game.title).toBe("New Good");
  });

  it("falls back to the default weights, and says so, when every weight is zero", async () => {
    seed([
      { title: "Panned", metacritic: 45, hltb_main: 10 },
      { title: "Acclaimed", metacritic: 95, hltb_main: 10 },
    ]);
    const off = "w_rating=0&w_unplayed=0&w_lengthFit=0&w_recency=0&w_taste=0";
    const res = await request(app).get(`/api/recommend?${off}`);
    expect(res.body.weightsFallback).toBe(true);
    expect(res.body.results[0].game.title).toBe("Acclaimed");
    expect(res.body.results[0].score).toBeGreaterThan(0);

    const tuned = await request(app).get("/api/recommend?w_rating=2");
    expect(tuned.body.weightsFallback).toBe(false);
  });

  it("only reports a weights fallback for modes that use the weights", async () => {
    seed([{ title: "Short", metacritic: 90, hltb_main: 3 }]);
    const off = "w_rating=0&w_unplayed=0&w_lengthFit=0&w_recency=0&w_taste=0";
    for (const mode of [
      "tonight",
      "quick-wins",
      "backlog-shame",
      "hidden-gems",
      "classics-missed",
    ]) {
      const res = await request(app).get(`/api/recommend?mode=${mode}&${off}`);
      expect(res.body.weightsFallback, mode).toBe(false);
    }
    const surprise = await request(app).get(`/api/recommend?mode=surprise&${off}`);
    expect(surprise.body.weightsFallback).toBe(true);
  });

  it("rerolls surprise away from the game named in exclude", async () => {
    seed([
      { title: "One", metacritic: 90, hltb_main: 10 },
      { title: "Two", metacritic: 85, hltb_main: 10 },
    ]);
    const first = await request(app).get("/api/recommend?mode=surprise");
    const id = first.body.results[0].game.id;
    for (let i = 0; i < 20; i++) {
      const next = await request(app).get(`/api/recommend?mode=surprise&exclude=${id}`);
      expect(next.body.results[0].game.id).not.toBe(id);
    }
  });

  it("rejects a repeated mode or time parameter rather than defaulting it", async () => {
    for (const q of ["time=bogus&time=finish-within", "time=", "mode=bogus&mode=play-next"]) {
      const res = await request(app).get(`/api/recommend?${q}`);
      expect(res.status, q).toBe(400);
    }
  });

  it("clamps an absurd limit instead of serializing the whole library", async () => {
    seed(
      Array.from({ length: 210 }, (_, i) => ({
        title: `Game ${i}`,
        metacritic: 80,
        hltb_main: 10,
      })),
    );
    const res = await request(app).get("/api/recommend?limit=99999");
    expect(res.body.count).toBe(200);
    // The pre-slice total still tells the truth about what matched.
    expect(res.body.total).toBe(210);
  });

  it("treats a negative limit as one game, not as everything bar the last few", async () => {
    seed(Array.from({ length: 5 }, (_, i) => ({ title: `Game ${i}`, metacritic: 80 + i })));
    const res = await request(app).get("/api/recommend?limit=-2");
    expect(res.body.count).toBe(1);
  });

  it("treats a negative weight as zero rather than inverting the ranking", async () => {
    const games = [
      { title: "Acclaimed", metacritic: 95, hltb_main: 10 },
      { title: "Panned", metacritic: 45, hltb_main: 10 },
    ];
    seed(games);
    const negative = await request(app).get("/api/recommend?w_rating=-2");
    const off = await request(app).get("/api/recommend?w_rating=0");
    const titles = (r: { body: { results: { game: { title: string } }[] } }) =>
      r.body.results.map((x) => x.game.title);
    expect(titles(negative)).toEqual(titles(off));
    // And specifically: the badly-reviewed game is not promoted to the top.
    expect(titles(negative)[0]).toBe("Acclaimed");
  });

  it("falls back to a weight's own default when its value is unreadable", async () => {
    seed([
      { title: "Old Great", metacritic: 95, hltb_main: 10, release_date: "2005-01-01" },
      { title: "New Good", metacritic: 78, hltb_main: 10, release_date: "2024-01-01" },
    ]);
    const garbage = await request(app).get("/api/recommend?w_rating=lots");
    const untouched = await request(app).get("/api/recommend");
    expect(garbage.body.results.map((r: { score: number }) => r.score)).toEqual(
      untouched.body.results.map((r: { score: number }) => r.score),
    );
  });

  it("ignores a budget that isn't a number instead of scoring every game NaN", async () => {
    seed([
      { title: "Short", metacritic: 90, hltb_main: 5 },
      { title: "Long", metacritic: 90, hltb_main: 80 },
    ]);
    const garbage = await request(app).get("/api/recommend?budget=whenever");
    const none = await request(app).get("/api/recommend");
    for (const r of garbage.body.results) expect(Number.isFinite(r.score)).toBe(true);
    expect(garbage.body.results.map((r: { score: number }) => r.score)).toEqual(
      none.body.results.map((r: { score: number }) => r.score),
    );
  });

  it("clamps maxDifficulty into the 1-5 scale the estimate uses", async () => {
    seed([
      { title: "Relaxing", metacritic: 90, hltb_main: 10, difficulty: 1 },
      { title: "Punishing", metacritic: 90, hltb_main: 10, difficulty: 5 },
    ]);
    // 0 clamps up to 1 rather than filtering the library down to nothing.
    const low = await request(app).get("/api/recommend?maxDifficulty=0");
    expect(low.body.results.map((r: { game: { title: string } }) => r.game.title)).toEqual([
      "Relaxing",
    ]);
    // 9 clamps down to 5, which is everything — the same as no filter.
    const high = await request(app).get("/api/recommend?maxDifficulty=9");
    expect(high.body.total).toBe(2);
  });
});

describe("GET /api/recommend?mood=", () => {
  const titles = (res: { body: { results: { game: { title: string } }[] } }) =>
    res.body.results.map((r) => r.game.title);

  it("narrows any mode to games that fit the mood, and says so in the reason", async () => {
    seed([
      { title: "Cozy Farm", metacritic: 80, hltb_main: 30, tags: ["Cozy"] },
      { title: "Hard Souls", metacritic: 95, hltb_main: 30, tags: ["Souls-like"] },
      { title: "Unknown", metacritic: 99, hltb_main: 30 },
    ]);
    const res = await request(app).get("/api/recommend?mode=play-next&mood=relaxing");
    expect(res.status).toBe(200);
    expect(titles(res)).toEqual(["Cozy Farm"]);
    expect(res.body.results[0].reason).toMatch(/relaxing$/);

    // A fixed-ranking mode is narrowed the same way.
    const shame = await request(app).get("/api/recommend?mode=backlog-shame&mood=challenging");
    expect(titles(shame)).toEqual(["Hard Souls"]);
  });

  it("keeps Surprise me inside the mood", async () => {
    seed([
      { title: "Co-op Shooter", metacritic: 70, hltb_main: 10, tags: ["Co-op"] },
      ...Array.from({ length: 10 }, (_, i) => ({
        title: `Solo ${i}`,
        metacritic: 95,
        hltb_main: 10,
        tags: ["Singleplayer"],
      })),
    ]);
    for (let i = 0; i < 5; i++) {
      const res = await request(app).get("/api/recommend?mode=surprise&mood=friends");
      expect(titles(res)).toEqual(["Co-op Shooter"]);
    }
  });

  it("splits Play with friends into online and one screen, from what the labels say", async () => {
    seed([
      { title: "Split Only", metacritic: 90, hltb_main: 10, tags: ["Split Screen"] },
      { title: "Online Only", metacritic: 85, hltb_main: 10, tags: ["Online Co-op"] },
      { title: "Plain Co-op", metacritic: 80, hltb_main: 10, tags: ["Co-op"] },
    ]);
    const online = await request(app).get("/api/recommend?mode=play-next&mood=friends-online");
    expect(titles(online)).toEqual(["Online Only"]);
    expect(online.body.results[0].reason).toMatch(/plays online with friends$/);
    const local = await request(app).get("/api/recommend?mode=play-next&mood=friends-local");
    expect(titles(local)).toEqual(["Split Only"]);
    expect(local.body.results[0].reason).toMatch(/plays with friends on one screen$/);
    const any = await request(app).get("/api/recommend?mode=play-next&mood=friends");
    expect(titles(any)).toEqual(["Split Only", "Online Only", "Plain Co-op"]);
  });

  it("ranks Something completely different by how unfamiliar a game is, from your playtime", async () => {
    seed([
      // What you play: RPGs. Finished games count even though they're never offered.
      { title: "RPG You Played", status: "finished", genres: ["RPG"], tags: ["Fantasy"] },
      { title: "Another RPG", playtime_minutes: 600, genres: ["RPG"], tags: ["Story Rich"] },
      // Candidates.
      { title: "More RPG", metacritic: 99, hltb_main: 10, genres: ["RPG"], tags: ["Fantasy"] },
      {
        title: "Mostly New",
        metacritic: 95,
        hltb_main: 10,
        genres: ["Platformer", "Puzzle"],
        tags: ["Fantasy"],
      },
      { title: "All New", metacritic: 70, hltb_main: 10, genres: ["Racing"], tags: ["Arcade"] },
    ]);
    const res = await request(app).get("/api/recommend?mode=play-next&mood=different");
    // All New outranks the better-rated Mostly New: within this mood, novelty
    // comes first and the mode's own score orders games equally novel.
    expect(titles(res)).toEqual(["All New", "Mostly New"]);
    expect(res.body.results[0].reason).toMatch(/unlike what you usually play$/);
  });

  it("counts set-aside games only among those that fit the mood", async () => {
    seed([
      { title: "Cozy", metacritic: 80, hltb_main: 10, tags: ["Cozy"] },
      { title: "Hard", metacritic: 80, hltb_main: 10, tags: ["Difficult"] },
    ]);
    getDb().prepare("UPDATE games SET never_recommend = 1").run();
    const res = await request(app).get("/api/recommend?mood=relaxing");
    expect(res.body.setAside).toBe(1);
  });

  it("rejects an unknown or repeated mood", async () => {
    expect((await request(app).get("/api/recommend?mood=sleepy")).status).toBe(400);
    expect((await request(app).get("/api/recommend?mood=story&mood=relaxing")).status).toBe(400);
  });

  it("treats an empty mood as no mood", async () => {
    seed([{ title: "Anything", metacritic: 80, hltb_main: 10 }]);
    const res = await request(app).get("/api/recommend?mood=");
    expect(res.status).toBe(200);
    expect(titles(res)).toEqual(["Anything"]);
  });
});

describe("presets", () => {
  const config = {
    mode: "quick-wins",
    timeMode: "play-for",
    budget: 1.5,
    weights: { rating: 1.2, unplayed: 0.8, lengthFit: 0.6, recency: 0, taste: 0.7 },
    genre: "Action",
    tag: "",
    maxDifficulty: 3,
    mood: "mindless",
    platform: "console",
    includeShelf: true,
  };
  const names = (res: { body: { presets: { name: string }[] } }) =>
    res.body.presets.map((p) => p.name);

  it("ships five read-only built-ins, Steam Deck not among them", async () => {
    const res = await request(app).get("/api/presets");
    expect(res.status).toBe(200);
    expect(names(res)).toEqual([
      "Weeknight",
      "Weekend",
      "With friends",
      "Clear my backlog",
      "Console night",
    ]);
    const consoleNight = res.body.presets.find((p: { name: string }) => p.name === "Console night");
    expect(consoleNight.config).toMatchObject({ platform: "console", includeShelf: true });
    // The page sends a budget in every time mode but Start something new, so a
    // built-in without one could never show as pressed once applied.
    for (const p of res.body.presets as { name: string; config: PresetConfig }[]) {
      if (p.config.timeMode !== "start-new") expect(p.config.budget, p.name).not.toBeNull();
    }
    expect(res.body.presets.every((p: { builtin: boolean }) => p.builtin)).toBe(true);
    const friends = res.body.presets.find((p: { name: string }) => p.name === "With friends");
    expect(friends.config.mood).toBe("friends");
    expect(res.body.hiddenBuiltins).toBe(0);
  });

  it("saves a preset with everything the tuning controls hold, after the built-ins", async () => {
    const res = await request(app).post("/api/presets").send({ name: "  Lunch break ", config });
    expect(res.status).toBe(201);
    expect(names(res).at(-1)).toBe("Lunch break");
    const saved = res.body.presets.at(-1);
    expect(saved).toEqual({ name: "Lunch break", builtin: false, config });
    // It survives a reload.
    const again = await request(app).get("/api/presets");
    expect(again.body.presets.at(-1)).toEqual(saved);
  });

  it("fills in what an older or partial config leaves out with the defaults", async () => {
    const res = await request(app)
      .post("/api/presets")
      .send({ name: "Bare", config: { mode: "tonight" } });
    expect(res.status).toBe(201);
    expect(res.body.presets.at(-1).config).toEqual({
      mode: "tonight",
      timeMode: "finish-within",
      budget: null,
      weights: { rating: 1, unplayed: 0.8, lengthFit: 0.6, recency: 0.3, taste: 0.7 },
      genre: "",
      tag: "",
      maxDifficulty: null,
      mood: null,
      platform: "",
      includeShelf: false,
    });
  });

  it("refuses a name that's taken unless asked to replace it", async () => {
    await request(app).post("/api/presets").send({ name: "Lunch", config });
    const clash = await request(app)
      .post("/api/presets")
      .send({ name: "lunch", config: { ...config, mode: "tonight" } });
    expect(clash.status).toBe(409);
    expect(clash.body.error).toMatch(/already/);

    const replaced = await request(app)
      .post("/api/presets")
      .send({ name: "lunch", config: { ...config, mode: "tonight" }, replace: true });
    expect(replaced.status).toBe(200);
    // One preset, still under its original name.
    expect(names(replaced).filter((n: string) => n.toLowerCase() === "lunch")).toEqual(["Lunch"]);
    expect(replaced.body.presets.at(-1).config.mode).toBe("tonight");
  });

  it("won't save over a built-in, even one you've deleted", async () => {
    const res = await request(app).post("/api/presets").send({ name: "weekend", config });
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/built-in/);
    await request(app).delete("/api/presets/Weekend");
    const after = await request(app)
      .post("/api/presets")
      .send({ name: "Weekend", config, replace: true });
    expect(after.status).toBe(400);
  });

  it("rejects a config the recommend route would refuse", async () => {
    const bad = [
      { name: "x", config: { ...config, mode: "bogus" } },
      { name: "x", config: { ...config, timeMode: "later" } },
      { name: "x", config: { ...config, budget: -1 } },
      { name: "x", config: { ...config, weights: { ...config.weights, rating: 3 } } },
      { name: "x", config: { ...config, maxDifficulty: 6 } },
      { name: "x", config: { ...config, mood: "sleepy" } },
      { name: "x", config: { ...config, genre: 4 } },
      { name: "x", config: { ...config, extra: true } },
      { name: ".", config },
      { name: "..", config },
      { name: "a\0b", config },
      { name: "", config },
      { name: "x".repeat(41), config },
      { name: "x" },
    ];
    for (const body of bad) {
      const res = await request(app).post("/api/presets").send(body);
      expect(res.status, JSON.stringify(body)).toBe(400);
    }
  });

  it("deletes your own presets for good, and built-ins until you restore them", async () => {
    await request(app).post("/api/presets").send({ name: "Mine", config });
    const gone = await request(app).delete("/api/presets/mine");
    expect(gone.status).toBe(200);
    expect(names(gone)).not.toContain("Mine");

    const builtin = await request(app).delete(`/api/presets/${encodeURIComponent("With friends")}`);
    expect(names(builtin)).not.toContain("With friends");
    expect(builtin.body.hiddenBuiltins).toBe(1);

    const restored = await request(app).post("/api/presets/restore-builtins");
    expect(names(restored)).toEqual([
      "Weeknight",
      "Weekend",
      "With friends",
      "Clear my backlog",
      "Console night",
    ]);
    expect(restored.body.hiddenBuiltins).toBe(0);
    // Your own deleted preset stays deleted.
    expect(names(restored)).not.toContain("Mine");

    expect((await request(app).delete("/api/presets/nothing")).status).toBe(404);
  });

  it("lets you edit and delete a preset you saved before a built-in took its name", async () => {
    getDb()
      .prepare("INSERT INTO presets (name, config) VALUES (?, ?)")
      .run("console night", JSON.stringify(config));
    const custom = encodeURIComponent("Console night (custom)");

    const edited = await request(app)
      .post("/api/presets")
      .send({ name: "Console night (custom)", config: { ...config, budget: 3 }, replace: true });
    expect(edited.status).toBe(200);

    const gone = await request(app).delete(`/api/presets/${custom}`);
    expect(names(gone)).not.toContain("Console night (custom)");
    // The built-in is still there: deleting yours didn't hide it.
    expect(names(gone)).toContain("Console night");
    expect(gone.body.hiddenBuiltins).toBe(0);
  });
});

describe("GET /api/recommend?mode=tonight", () => {
  it("only offers games already under way, closest to done first", async () => {
    seed([
      // 15h in on a 20h game: 5h left.
      { title: "Nearly Done", status: "playing", hltb_main: 20, playtime_minutes: 900 },
      // 2h in on a 60h game: 58h left, way past a 6h evening.
      { title: "Barely Started", status: "playing", hltb_main: 60, playtime_minutes: 120 },
      { title: "Not Started", status: "unplayed", hltb_main: 5 },
      { title: "Already Done", status: "finished", hltb_main: 5, playtime_minutes: 300 },
    ]);
    const res = await request(app).get("/api/recommend?mode=tonight&budget=6");

    const titles = res.body.results.map((r: { game: { title: string } }) => r.game.title);
    expect(titles).toEqual(["Nearly Done", "Barely Started"]);
    expect(res.body.results[0].reason).toMatch(/5h left of 20h/);
  });

  it("ranks a game that fits the budget above one played past its estimate", async () => {
    seed([
      { title: "Overrun", status: "playing", metacritic: 95, hltb_main: 10, playtime_minutes: 900 },
      {
        title: "Two Hours Left",
        status: "playing",
        metacritic: 60,
        hltb_main: 10,
        playtime_minutes: 480,
      },
    ]);
    const res = await request(app).get("/api/recommend?mode=tonight&budget=3");
    const titles = res.body.results.map((r: { game: { title: string } }) => r.game.title);
    expect(titles).toEqual(["Two Hours Left", "Overrun"]);
  });

  it("says so when a game is past its main story", async () => {
    seed([{ title: "Overrun", status: "playing", hltb_main: 10, playtime_minutes: 900 }]);
    const res = await request(app).get("/api/recommend?mode=tonight");
    expect(res.body.results[0].reason).toMatch(/past the 10h estimate — time left unknown/);
  });

  it("copes with a game of unknown length", async () => {
    seed([{ title: "Unknown Length", status: "playing", hltb_main: null, playtime_minutes: 300 }]);
    const res = await request(app).get("/api/recommend?mode=tonight");
    expect(res.body.results[0].reason).toMatch(/length unknown/);
  });
});

describe("user-authored data survives", () => {
  /**
   * Status, rating, notes and shortlist position are the only things here that
   * can't be recovered by re-syncing. The upserts avoid them by listing columns
   * explicitly rather than replacing the row — which is easy to lose the day
   * someone reaches for INSERT ... ON CONFLICT DO UPDATE SET excluded.*.
   */
  async function authorEverything(id: number) {
    await request(app).patch(`/api/games/${id}`).send({ status: "playing" });
    await request(app)
      .patch(`/api/games/${id}`)
      .send({ personal_rating: 9, notes: "stuck on the swamp" });
    await request(app).post(`/api/queue/${id}`);
  }

  const authored = (body: { games: { title: string }[] }, title: string) =>
    body.games.find((g) => g.title === title);

  it("a Steam sync doesn't overwrite what you wrote", async () => {
    // The mocked library contains Portal 2, so this row gets *updated*, not added.
    seed([{ title: "Portal 2" }]);
    await authorEverything(1);

    const res = await request(app).post("/api/sync/steam");
    expect(res.body.updated).toBeGreaterThan(0);

    const games = await request(app).get("/api/games");
    expect(authored(games.body, "Portal 2")).toMatchObject({
      status: "playing",
      personal_rating: 9,
      notes: "stuck on the swamp",
      queue_position: 1,
    });
  });

  it("reports a cross-store merge so a wrong one is visible", async () => {
    seed([{ title: "Portal 2", store: "epic" }]);

    const res = await request(app).post("/api/sync/steam");

    expect(res.body.merged).toEqual([{ title: "Portal 2", into: "Portal 2", store: "epic" }]);
  });

  it("an import doesn't overwrite what you wrote", async () => {
    seed([{ title: "Portal 2" }]);
    await authorEverything(1);

    await request(app)
      .post("/api/sync/import")
      .send({ store: "gog", text: "title,playtime_hours\nPortal 2,12" });

    const games = await request(app).get("/api/games");
    expect(authored(games.body, "Portal 2")).toMatchObject({
      status: "playing",
      personal_rating: 9,
      notes: "stuck on the swamp",
      queue_position: 1,
    });
  });

  it("enrichment doesn't overwrite what you wrote", async () => {
    seed([{ title: "Portal 2" }]);
    await authorEverything(1);

    await request(app).post("/api/sync/enrich/refresh");

    const games = await request(app).get("/api/games");
    expect(authored(games.body, "Portal 2")).toMatchObject({
      status: "playing",
      personal_rating: 9,
      notes: "stuck on the swamp",
      queue_position: 1,
    });
  });

  it("a status you set by hand outlives repeated syncs", async () => {
    // Dota 2 in the mock has 5000 minutes, so the playtime inference wants it
    // to be 'playing'. Saying otherwise has to stick.
    await request(app).post("/api/sync/steam");
    const first = await request(app).get("/api/games");
    const dota = authored(first.body, "Dota 2") as { id: number };
    await request(app).patch(`/api/games/${dota.id}`).send({ status: "abandoned" });

    await request(app).post("/api/sync/steam");
    await request(app).post("/api/sync/steam");

    const after = await request(app).get("/api/games");
    expect(authored(after.body, "Dota 2")).toMatchObject({ status: "abandoned" });
  });
});

describe("learned taste", () => {
  /** A history of finishing RPGs and dropping shooters. */
  function seedHistory() {
    seed([
      ...Array.from({ length: 4 }, (_, i) => ({
        title: `Finished RPG ${i}`,
        status: "finished",
        genres: ["RPG"],
      })),
      ...Array.from({ length: 4 }, (_, i) => ({
        title: `Dropped Shooter ${i}`,
        status: "abandoned",
        genres: ["Shooter"],
      })),
    ]);
  }

  it("prefers a genre you finish over a better-rated one you drop", async () => {
    seedHistory();
    seed([
      { title: "New Shooter", metacritic: 92, hltb_main: 10, genres: ["Shooter"] },
      { title: "New RPG", metacritic: 80, hltb_main: 10, genres: ["RPG"] },
    ]);

    const learned = await request(app).get("/api/recommend?mode=play-next");
    expect(learned.body.results[0].game.title).toBe("New RPG");

    // Turning the component off hands the ranking back to the critic score.
    const off = await request(app).get("/api/recommend?mode=play-next&w_taste=0");
    expect(off.body.results[0].game.title).toBe("New Shooter");
  });

  it("changes nothing when there is no history to learn from", async () => {
    seed([
      { title: "Better", metacritic: 92, hltb_main: 10, genres: ["Shooter"] },
      { title: "Worse", metacritic: 80, hltb_main: 10, genres: ["RPG"] },
    ]);
    const on = await request(app).get("/api/recommend?mode=play-next");
    const off = await request(app).get("/api/recommend?mode=play-next&w_taste=0");

    const titles = (r: typeof on) =>
      r.body.results.map((x: { game: { title: string } }) => x.game.title);
    expect(titles(on)).toEqual(titles(off));
    expect(titles(on)[0]).toBe("Better");
  });

  it("learns from the whole library, not just what the filters let through", async () => {
    seedHistory();
    seed([{ title: "New RPG", metacritic: 80, hltb_main: 10, genres: ["RPG"] }]);

    // Filtering to RPG hides every shooter from `recommend`, but the profile is
    // built separately — so the RPG affinity still reflects the dropped ones.
    const filtered = await request(app).get("/api/recommend?mode=play-next&genre=RPG");
    const unfiltered = await request(app).get("/api/recommend?mode=play-next");
    const scoreOf = (r: typeof filtered) =>
      r.body.results.find((x: { game: { title: string } }) => x.game.title === "New RPG").score;
    expect(scoreOf(filtered)).toBe(scoreOf(unfiltered));
  });

  it("reports what it learned, and admits when it hasn't", async () => {
    const cold = await request(app).get("/api/stats");
    expect(cold.body.taste).toMatchObject({ observations: 0, liked: [], disliked: [] });

    seedHistory();
    const warm = await request(app).get("/api/stats");
    expect(warm.body.taste.observations).toBe(8);
    expect(warm.body.taste.liked.map((t: { key: string }) => t.key)).toContain("rpg");
    expect(warm.body.taste.disliked.map((t: { key: string }) => t.key)).toContain("shooter");
  });

  it("stays out of the modes that don't use the composite score", async () => {
    seedHistory();
    seed([
      { title: "Quick Shooter", metacritic: 92, hltb_main: 3, genres: ["Shooter"] },
      { title: "Quick RPG", metacritic: 80, hltb_main: 3, genres: ["RPG"] },
    ]);

    // quick-wins, backlog-shame, hidden-gems and classics-missed have their own
    // fixed ranking. The weight is parsed for every mode, so nothing but this
    // stops it leaking into them.
    for (const mode of ["quick-wins", "backlog-shame"]) {
      const on = await request(app).get(`/api/recommend?mode=${mode}`);
      const off = await request(app).get(`/api/recommend?mode=${mode}&w_taste=0`);
      const titles = (r: typeof on) =>
        r.body.results.map((x: { game: { title: string } }) => x.game.title);
      expect(titles(on)).toEqual(titles(off));
      expect(titles(on)[0]).toBe("Quick Shooter");
    }
  });

  it("counts a hidden game as evidence even though it's never recommended", async () => {
    seed([
      ...Array.from({ length: 4 }, (_, i) => ({
        title: `Hidden Drop ${i}`,
        status: "abandoned",
        genres: ["Shooter"],
        hidden: 1,
      })),
      ...Array.from({ length: 4 }, (_, i) => ({
        title: `Finished RPG ${i}`,
        status: "finished",
        genres: ["RPG"],
      })),
    ]);
    const res = await request(app).get("/api/stats");
    expect(res.body.taste.disliked.map((t: { key: string }) => t.key)).toContain("shooter");
  });
});

describe("personal rating and notes", () => {
  it("stores a rating and a note", async () => {
    seed([{ title: "Hades" }]);
    const res = await request(app)
      .patch("/api/games/1")
      .send({ personal_rating: 9, notes: "  best run-based game  " });

    expect(res.status).toBe(200);
    expect(res.body.personal_rating).toBe(9);
    // Trimmed on the way in, so a stray newline isn't stored as a note.
    expect(res.body.notes).toBe("best run-based game");
  });

  it("treats an emptied note as cleared", async () => {
    seed([{ title: "Hades" }]);
    await request(app).patch("/api/games/1").send({ notes: "a thought" });
    const res = await request(app).patch("/api/games/1").send({ notes: "   " });
    expect(res.body.notes).toBeNull();
  });

  it("rejects a rating outside 1-10", async () => {
    seed([{ title: "Hades" }]);
    for (const bad of [0, 11, 5.5]) {
      const res = await request(app).patch("/api/games/1").send({ personal_rating: bad });
      expect(res.status).toBe(400);
    }
    expect((await request(app).patch("/api/games/1").send({ personal_rating: null })).status).toBe(
      200,
    );
  });

  it("ranks by your score over the critics'", async () => {
    seed([
      { title: "Critics Loved It", metacritic: 95, hltb_main: 10 },
      { title: "You Loved It", metacritic: 60, hltb_main: 10 },
    ]);
    const before = await request(app).get("/api/recommend?w_rating=2&w_unplayed=0&w_recency=0");
    expect(before.body.results[0].game.title).toBe("Critics Loved It");

    const you = (await request(app).get("/api/games")).body.games.find(
      (g: { title: string }) => g.title === "You Loved It",
    );
    await request(app).patch(`/api/games/${you.id}`).send({ personal_rating: 10 });

    const after = await request(app).get("/api/recommend?w_rating=2&w_unplayed=0&w_recency=0");
    expect(after.body.results[0].game.title).toBe("You Loved It");
    expect(after.body.results[0].game.effective_rating).toBe(100);
  });
});

describe("shortlist routes", () => {
  it("adds, reorders and removes, always returning the current list", async () => {
    seed([{ title: "A" }, { title: "B" }]);

    const added = await request(app).post("/api/queue/1");
    expect(added.status).toBe(200);
    await request(app).post("/api/queue/2");

    const moved = await request(app).post("/api/queue/2/move").send({ direction: "up" });
    expect(moved.body.games.map((g: { title: string }) => g.title)).toEqual(["B", "A"]);
    expect(moved.body.games[0].queue_position).toBe(1);

    const removed = await request(app).delete("/api/queue/2");
    expect(removed.body.games.map((g: { title: string }) => g.title)).toEqual(["A"]);
  });

  it("rejects a bad direction", async () => {
    seed([{ title: "A" }]);
    await request(app).post("/api/queue/1");
    const res = await request(app).post("/api/queue/1/move").send({ direction: "sideways" });
    expect(res.status).toBe(400);
  });

  it("404s on adding a game that doesn't exist", async () => {
    const res = await request(app).post("/api/queue/999");
    expect(res.status).toBe(404);
  });

  it("surfaces the shortlist position on the game itself", async () => {
    seed([{ title: "A" }]);
    await request(app).post("/api/queue/1");
    const games = await request(app).get("/api/games");
    expect(games.body.games[0].queue_position).toBe(1);
  });
});

describe("Continue playing", () => {
  it("uses recent play below the hours threshold, respects manual choices and survives a private profile", async () => {
    const steam = await import("../sources/steam.js");
    const recent = vi.mocked(steam.fetchRecentlyPlayed);
    recent.mockResolvedValueOnce([620]);
    const result = await request(app).post("/api/sync/steam");
    expect(result.body.promoted).toBe(2);
    const games = (await request(app).get("/api/continue")).body.games;
    expect(games[0]).toMatchObject({ title: "Portal 2", activity: "recent", last_played_at: null });
    await request(app).patch(`/api/games/${games[0].id}`).send({ status: "unplayed" }).expect(200);
    recent.mockResolvedValueOnce([620]);
    await request(app).post("/api/sync/steam").expect(200);
    recent.mockRejectedValueOnce(new Error("private"));
    await request(app).post("/api/sync/steam").expect(200);
    expect(
      (await request(app).get("/api/continue")).body.games.map((g: { title: string }) => g.title),
    ).toEqual(["Dota 2"]);
  });

  it("uses exact Steam dates, keeps unknown dates neutral and excludes hidden or completed games", async () => {
    const steam = await import("../sources/steam.js");
    vi.mocked(steam.fetchOwnedGames).mockResolvedValueOnce([
      { appid: 620, name: "Portal 2", playtime_forever: 400, rtime_last_played: 1609459200 },
    ]);
    await request(app).post("/api/sync/steam").expect(200);
    seed([
      { title: "Hidden", status: "playing", hidden: 1 },
      { title: "Done", status: "finished" },
      { title: "Undated", status: "playing" },
    ]);
    const games = (await request(app).get("/api/continue")).body.games;
    expect(games).toMatchObject([
      { title: "Undated", activity: "ongoing", remaining_hours: null },
      { title: "Portal 2", activity: "stalled", last_played_at: "2021-01-01T00:00:00.000Z" },
    ]);
  });

  it("lets manual progress override playtime and clears it without changing status", async () => {
    seed([{ title: "Journey", status: "playing", hltb_main: 10, playtime_minutes: 660 }]);
    for (const progress_pct of [-1, 101, 5.5, "50"])
      await request(app).patch("/api/games/1").send({ progress_pct }).expect(400);
    await request(app).patch("/api/games/1").send({ progress_pct: 75 }).expect(200);
    expect(
      (await request(app).get("/api/recommend?mode=tonight")).body.results[0].reason,
    ).toContain("75% through");
    expect((await request(app).get("/api/continue")).body.games[0]).toMatchObject({
      remaining_hours: 2.5,
      progress_pct: 75,
    });
    await request(app).patch("/api/games/1").send({ progress_pct: null }).expect(200);
    expect((await request(app).get("/api/continue")).body.games[0].remaining_hours).toBeNull();
  });
});

describe("sync routes", () => {
  it("POST /api/sync/steam upserts mocked owned games", async () => {
    const res = await request(app).post("/api/sync/steam");
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ source: "steam", fetched: 2, added: 2, updated: 0 });
    const games = await request(app).get("/api/games");
    expect(games.body.count).toBe(2);
  });

  it("marks a game with real hours on it as playing, and leaves a barely-touched one alone", async () => {
    // The mocked library has Dota 2 at 5000 minutes and Portal 2 at 30.
    const res = await request(app).post("/api/sync/steam");
    expect(res.body.promoted).toBe(1);

    const games = await request(app).get("/api/games");
    const byTitle = Object.fromEntries(
      games.body.games.map((g: { title: string; status: string }) => [g.title, g.status]),
    );
    expect(byTitle["Dota 2"]).toBe("playing");
    expect(byTitle["Portal 2"]).toBe("unplayed");
  });

  it("never overrides a status the user set by hand", async () => {
    await request(app).post("/api/sync/steam");
    const games = await request(app).get("/api/games");
    const dota = games.body.games.find((g: { title: string }) => g.title === "Dota 2");
    expect(dota.status).toBe("playing");

    // Deliberately putting it back stamps status_changed_at, which is the
    // signal that the inference must stop touching this row.
    const patched = await request(app).patch(`/api/games/${dota.id}`).send({ status: "unplayed" });
    expect(patched.body.status).toBe("unplayed");

    const again = await request(app).post("/api/sync/steam");
    expect(again.body.promoted).toBe(0);
    const after = await request(app).get("/api/games");
    expect(after.body.games.find((g: { title: string }) => g.title === "Dota 2").status).toBe(
      "unplayed",
    );
  });

  it("infers status from imported playtime too", async () => {
    const res = await request(app)
      .post("/api/sync/import")
      .send({ store: "gog", text: "title,playtime_hours\nDeep Rock Galactic,40\nBriefly Tried,1" });
    expect(res.body.promoted).toBe(1);

    const games = await request(app).get("/api/games");
    const byTitle = Object.fromEntries(
      games.body.games.map((g: { title: string; status: string }) => [g.title, g.status]),
    );
    expect(byTitle["Deep Rock Galactic"]).toBe("playing");
    expect(byTitle["Briefly Tried"]).toBe("unplayed");
  });

  it("reports promoted: 0 for Epic, which carries no playtime", async () => {
    const res = await request(app).post("/api/sync/epic/manual").send({ titles: "Control" });
    expect(res.body.promoted).toBe(0);
  });

  it("POST /api/sync/epic/manual parses pasted titles and merges duplicates", async () => {
    seed([{ title: "Portal 2" }]);
    const res = await request(app)
      .post("/api/sync/epic/manual")
      .send({ titles: "Portal 2\nControl\n\n" });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ fetched: 2, added: 1, updated: 1 });
    const games = await request(app).get("/api/games");
    const portal = games.body.games.find((g: { title: string }) => g.title === "Portal 2");
    expect(portal.store).toBe("both");
  });

  it("POST /api/sync/epic/manual rejects a missing body", async () => {
    const res = await request(app).post("/api/sync/epic/manual").send({});
    expect(res.status).toBe(400);
  });

  it("POST /api/sync/import adds CSV titles under the chosen store without duplicating", async () => {
    seed([{ title: "Portal 2" }]);
    const res = await request(app)
      .post("/api/sync/import")
      .send({ store: "gog", text: "title,playtime_hours\nThe Witcher 3,50\nPortal 2,1" });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ source: "gog", fetched: 2, added: 1, updated: 1 });

    const games = await request(app).get("/api/games?store=gog");
    expect(games.body.games).toHaveLength(1);
    expect(games.body.games[0]).toMatchObject({
      title: "The Witcher 3",
      store: "gog",
      playtime_minutes: 3000,
    });
    // The existing Steam copy keeps its store.
    const portal = (await request(app).get("/api/games?search=portal")).body.games[0];
    expect(portal.store).toBe("steam");
  });

  it("POST /api/sync/import rejects bad stores and missing text", async () => {
    expect(
      (await request(app).post("/api/sync/import").send({ store: "amazon", text: "x" })).status,
    ).toBe(400);
    expect((await request(app).post("/api/sync/import").send({ store: "gog" })).status).toBe(400);
  });

  it("POST /api/sync/enrich/refresh requeues already-enriched games", async () => {
    seed([{ title: "A" }, { title: "B" }]);
    getDb().prepare("UPDATE games SET enrich_status = 'done'").run();

    const res = await request(app).post("/api/sync/enrich/refresh");
    expect(res.status).toBe(200);
    expect(res.body.requeued).toBe(2);

    const status = await request(app).get("/api/sync/status");
    expect(status.body.library.enriched).toBe(0);
  });

  it("counts the games a lengths-only retry would ask about", async () => {
    seed([
      { title: "Missing" },
      { title: "Has One", hltb_main: 10 },
      { title: "Hidden", hidden: 1 },
      { title: "Done With It", status: "finished" },
    ]);
    const res = await request(app).get("/api/sync/status");
    expect(res.body.library.missing_length).toBe(1);
  });

  it("POST /api/sync/enrich/lengths does nothing when no length is missing", async () => {
    seed([{ title: "Has One", hltb_main: 10 }]);
    const res = await request(app).post("/api/sync/enrich/lengths");
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ started: false, total: 0 });
  });

  it("POST /api/sync/enrich says why when a single game's refresh is in the way", async () => {
    const { startEnrichment } = await import("../lib/enrich.js");
    vi.mocked(startEnrichment).mockReturnValueOnce({ started: false, busy: true });
    const res = await request(app).post("/api/sync/enrich");
    expect(res.status).toBe(409);
    expect(res.body.error).toMatch(/being refreshed/);
  });

  it("refuses to requeue the library while a single game is being refreshed", async () => {
    const { refreshInFlight } = await import("../lib/enrich.js");
    seed([{ title: "A" }]);
    getDb().prepare("UPDATE games SET enrich_status = 'failed', enrich_error = 'x'").run();
    for (const path of ["/api/sync/enrich/refresh", "/api/sync/enrich/retry-failed"]) {
      vi.mocked(refreshInFlight).mockReturnValueOnce(true);
      const res = await request(app).post(path);
      expect(res.status).toBe(409);
    }
    // Nothing was requeued, and the failure is still there to read.
    expect(getDb().prepare("SELECT enrich_status, enrich_error FROM games").get()).toEqual({
      enrich_status: "failed",
      enrich_error: "x",
    });
  });

  it("POST /api/sync/enrich/cancel reports when there was nothing to cancel", async () => {
    const res = await request(app).post("/api/sync/enrich/cancel");
    expect(res.status).toBe(200);
    expect(res.body.cancelling).toBe(false);
  });

  it("GET /api/sync/status reports library counts and enrichment state", async () => {
    seed([{ title: "A" }, { title: "B", store: "epic" }]);
    const res = await request(app).get("/api/sync/status");
    expect(res.status).toBe(200);
    expect(res.body.library).toMatchObject({ total: 2, steam: 1, epic: 1 });
    expect(res.body.enrichment).toMatchObject({ running: false });
    expect(res.body.config).toHaveProperty("steamConfigured");
  });

  it("GET /api/sync/status counts games still awaiting enrichment", async () => {
    seed([{ title: "A" }, { title: "B" }]);
    const before = await request(app).get("/api/sync/status");
    expect(before.body.library.enrich_pending).toBe(2);

    getDb().prepare("UPDATE games SET enrich_status = 'done' WHERE title = 'A'").run();
    const after = await request(app).get("/api/sync/status");
    expect(after.body.library.enrich_pending).toBe(1);
    expect(after.body.library.enriched).toBe(1);
  });
});

describe("play history and stats", () => {
  it("records status_changed_at and finished_at on status transitions", async () => {
    seed([{ title: "Hades" }]);
    const playing = await request(app).patch("/api/games/1").send({ status: "playing" });
    expect(playing.body.status_changed_at).toBeTruthy();
    expect(playing.body.finished_at).toBeNull();

    const finished = await request(app).patch("/api/games/1").send({ status: "finished" });
    expect(finished.body.finished_at).toBeTruthy();

    // Re-sending the same status must not bump the timestamps.
    const again = await request(app).patch("/api/games/1").send({ status: "finished" });
    expect(again.body.finished_at).toBe(finished.body.finished_at);
    expect(again.body.status_changed_at).toBe(finished.body.status_changed_at);
  });

  it("GET /api/stats aggregates status counts, backlog, and finishes by year", async () => {
    seed([
      { title: "Backlog A", hltb_main: 10 },
      { title: "Backlog B" },
      { title: "Old Finish", status: "finished" },
      { title: "Dropped", status: "abandoned" },
      { title: "Hidden", hidden: 1 },
    ]);
    await request(app).patch("/api/games/2").send({ status: "finished" });

    const res = await request(app).get("/api/stats");
    expect(res.status).toBe(200);
    expect(res.body.statusCounts).toMatchObject({ unplayed: 1, finished: 2, abandoned: 1 });
    expect(res.body.backlog).toMatchObject({ games: 1, knownHours: 10, unknownLength: 0 });
    expect(res.body.untrackedFinishes).toBe(1);
    expect(res.body.abandonmentRate).toBe(33);
    const year = String(new Date().getFullYear());
    expect(res.body.finishedByYear).toEqual([{ year, n: 1 }]);
    expect(res.body.recentFinishes.map((g: { title: string }) => g.title)).toEqual(["Backlog B"]);
  });

  it("costs unsized backlog games at the median known length", async () => {
    seed([
      { title: "Short", hltb_main: 5 },
      { title: "Medium", hltb_main: 10 },
      { title: "Long", hltb_main: 100 },
      { title: "Unsized A" },
      { title: "Unsized B" },
    ]);
    const res = await request(app).get("/api/stats");

    // Median of 5/10/100 is 10 — a mean would let the 100h outlier inflate it.
    expect(res.body.backlog).toMatchObject({
      knownHours: 115,
      unknownLength: 2,
      medianLength: 10,
      estimatedHours: 135,
    });
  });

  it("averages the two middle lengths when the count is even", async () => {
    seed([
      { title: "Short", hltb_main: 4 },
      { title: "Medium", hltb_main: 10 },
      { title: "Long", hltb_main: 20 },
      { title: "Epic", hltb_main: 100 },
      { title: "Unsized" },
    ]);
    const res = await request(app).get("/api/stats");

    // (10 + 20) / 2 = 15. Taking the upper middle alone said 20.
    expect(res.body.backlog).toMatchObject({
      knownHours: 134,
      unknownLength: 1,
      medianLength: 15,
      estimatedHours: 149,
    });
  });

  it("estimates from the exact median and rounds only the displayed one", async () => {
    seed([
      { title: "A", hltb_main: 12.7 },
      { title: "B", hltb_main: 12.8 },
      ...Array.from({ length: 100 }, (_, i) => ({ title: `Unsized ${i}` })),
    ]);
    const res = await request(app).get("/api/stats");
    // 25.5 known + 100 × 12.75 = 1300.5 → 1301. Rounding the median to 12.8
    // first would multiply the error by 100 and say 1306.
    expect(res.body.backlog.estimatedHours).toBe(1301);
    expect(res.body.backlog.medianLength).toBe(12.8);
  });

  it("leaves the backlog estimate null when no length is known at all", async () => {
    seed([{ title: "A" }, { title: "B" }]);
    const res = await request(app).get("/api/stats");
    expect(res.body.backlog.estimatedHours).toBeNull();
    expect(res.body.backlog.medianLength).toBeNull();
  });

  it("reports playtime by genre, counting a multi-genre game under each", async () => {
    seed([
      { title: "A", genres: ["Action", "RPG"], playtime_minutes: 600 },
      { title: "B", genres: ["RPG"], playtime_minutes: 300 },
      { title: "Never Played", genres: ["Puzzle"] },
      { title: "Hidden", genres: ["RPG"], playtime_minutes: 6000, hidden: 1 },
    ]);
    const res = await request(app).get("/api/stats");

    expect(res.body.genres).toEqual([
      { genre: "RPG", games: 2, hours: 15 },
      { genre: "Action", games: 1, hours: 10 },
    ]);
  });

  it("summarises your own ratings", async () => {
    seed([{ title: "A" }, { title: "B" }, { title: "C" }]);
    const empty = await request(app).get("/api/stats");
    expect(empty.body.personal).toMatchObject({ rated: 0, average: null, top: [] });

    await request(app).patch("/api/games/1").send({ personal_rating: 9 });
    await request(app).patch("/api/games/2").send({ personal_rating: 6 });

    const res = await request(app).get("/api/stats");
    expect(res.body.personal.rated).toBe(2);
    expect(res.body.personal.average).toBe(7.5);
    expect(res.body.personal.top.map((g: { title: string }) => g.title)).toEqual(["A", "B"]);
  });

  it("compares this year's finishes with last year's", async () => {
    seed([{ title: "A" }, { title: "B" }]);
    await request(app).patch("/api/games/1").send({ status: "finished" });
    getDb()
      .prepare("UPDATE games SET status = 'finished', finished_at = ? WHERE title = 'B'")
      .run(`${new Date().getFullYear() - 1}-06-01T00:00:00.000Z`);

    const res = await request(app).get("/api/stats");
    expect(res.body.finishedThisYear).toBe(1);
    expect(res.body.finishedLastYear).toBe(1);
  });
});

describe("settings routes", () => {
  it("saves settings, masks API keys, and reflects them in sync status", async () => {
    const put = await request(app)
      .put("/api/settings")
      .send({ steam_api_key: "ABCDEF123456", steam_id: "76561198000000000" });
    expect(put.status).toBe(200);
    expect(put.body.steam_api_key).toMatchObject({
      configured: true,
      source: "settings",
      preview: "…3456",
    });
    expect(put.body.steam_id.preview).toBe("76561198000000000");

    const status = await request(app).get("/api/sync/status");
    expect(status.body.config.steamConfigured).toBe(true);
    expect(status.body.config.rawgConfigured).toBe(false);
    expect(status.body.config.igdbConfigured).toBe(false);
  });

  it("needs both IGDB values before calling it configured, and masks both", async () => {
    const half = await request(app).put("/api/settings").send({ igdb_client_id: "abcd1234wxyz" });
    expect(half.body.igdb_client_id).toMatchObject({ configured: true, preview: "…wxyz" });
    expect((await request(app).get("/api/sync/status")).body.config.igdbConfigured).toBe(false);

    const full = await request(app)
      .put("/api/settings")
      .send({ igdb_client_secret: "s3cr3tvalue9876" });
    expect(full.body.igdb_client_secret.preview).toBe("…9876");
    expect((await request(app).get("/api/sync/status")).body.config.igdbConfigured).toBe(true);
  });

  it("clears a setting with null", async () => {
    await request(app).put("/api/settings").send({ rawg_api_key: "secret-key" });
    const cleared = await request(app).put("/api/settings").send({ rawg_api_key: null });
    expect(cleared.status).toBe(200);
    expect(cleared.body.rawg_api_key.configured).toBe(false);
  });

  it("rejects unknown-only or malformed bodies", async () => {
    expect((await request(app).put("/api/settings").send({ nonsense: "x" })).status).toBe(400);
    expect((await request(app).put("/api/settings").send({ steam_id: 42 })).status).toBe(400);
  });
});

describe("backup and restore", () => {
  /** Marks a game so it has something worth backing up. */
  async function author(id: number) {
    await request(app).patch(`/api/games/${id}`).send({ status: "finished" });
    await request(app)
      .patch(`/api/games/${id}`)
      .send({ personal_rating: 9, notes: "one more run" });
  }

  it("serves the backup as a file the browser will download", async () => {
    seed([{ title: "Hades" }]);
    await author(1);

    const res = await request(app).get("/api/export");

    expect(res.status).toBe(200);
    expect(res.headers["content-disposition"]).toMatch(
      /attachment; filename="whatgamesnext-backup-\d{4}-\d{2}-\d{2}\.json"/,
    );
    expect(res.body.games).toHaveLength(1);
    expect(res.body.games[0]).toMatchObject({ title: "Hades", personal_rating: 9 });
  });

  it("serves a CSV for a spreadsheet", async () => {
    seed([{ title: "Hades" }]);
    await author(1);

    const res = await request(app).get("/api/export?format=csv");

    expect(res.headers["content-disposition"]).toMatch(/\.csv"/);
    expect(res.text.split("\n")[0]).toContain("personal_rating");
    expect(res.text).toContain("one more run");
  });

  it("puts back what you wrote after the database was rebuilt", async () => {
    seed([{ title: "Hades" }]);
    await author(1);
    const backup = (await request(app).get("/api/export")).body;

    // What starting over actually looks like: delete data/games.db, sync again.
    getDb().exec("DELETE FROM games");
    seed([{ title: "Hades" }]);

    const res = await request(app)
      .post("/api/import")
      .send({ text: JSON.stringify(backup) });

    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ restored: 1, notFound: [] });
    const games = await request(app).get("/api/games");
    expect(games.body.games[0]).toMatchObject({
      status: "finished",
      personal_rating: 9,
      notes: "one more run",
    });
  });

  it("says what is wrong with a file it won't take", async () => {
    const res = await request(app).post("/api/import").send({ text: "not a backup" });

    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/`title` column/);
  });

  it("takes a backup too big for the app-wide body limit", async () => {
    // The rest of the API parses under a 2mb limit, and a real library with a
    // note on every game goes past that — which is the whole reason the restore
    // route parses under its own 10mb one.
    seed(Array.from({ length: 1100 }, (_, i) => ({ title: `Game ${i}` })));
    getDb().exec(`UPDATE games SET status = 'finished', notes = '${"n".repeat(2000)}'`);
    const text = JSON.stringify((await request(app).get("/api/export")).body);
    expect(text.length).toBeGreaterThan(2 * 1024 * 1024);
    getDb().exec("UPDATE games SET status = 'unplayed', notes = NULL");

    const res = await request(app).post("/api/import").send({ text });

    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ restored: 1100, notFound: [] });
  });

  it("says a file past the restore limit is too large", async () => {
    const res = await request(app)
      .post("/api/import")
      .set("Content-Type", "application/json")
      .send(JSON.stringify({ text: "x".repeat((RESTORE_LIMIT_MB + 1) * 1024 * 1024) }));

    expect(res.status).toBe(413);
    expect(res.body.error).toMatch(new RegExp(`too large.*${RESTORE_LIMIT_MB} MB`));
  });

  it("restores a backup whose activity history is past the old 10 MB limit, once", async () => {
    // A history this long is decades of daily syncs; the point is that the
    // app never writes a backup it can't take back (RESTORE_LIMIT_MB).
    seed([{ title: "Hades" }]);
    const insert = getDb().prepare(
      `INSERT INTO activity (key, title, normalized_title, platform, kind, source, observed_at,
         minutes)
       VALUES (?, 'Hades', 'hades', 'pc', 'playtime', 'sync', '2026-12-01T10:00:00.000Z', 30)`,
    );
    getDb().transaction(() => {
      for (let i = 0; i < 30_000; i++) insert.run(`key-${i}`);
    })();
    const text = (await request(app).get("/api/export")).text;
    const body = JSON.stringify({ text });
    expect(body.length).toBeGreaterThan(10 * 1024 * 1024);

    getDb().exec("DELETE FROM activity");
    const preview = await request(app)
      .post("/api/import/preview")
      .set("Content-Type", "application/json")
      .send(body);
    expect(preview.status).toBe(200);
    // Counts, not the entries: the preview mustn't send the file back.
    expect(preview.body.activity).toEqual({ add: 30_000, drop: 0 });
    expect(JSON.stringify(preview.body).length).toBeLessThan(10_000);

    const post = () =>
      request(app).post("/api/import").set("Content-Type", "application/json").send(body);
    expect((await post()).body.activity).toBe(30_000);
    expect((await post()).body.activity).toBe(0);
    expect(getDb().prepare("SELECT COUNT(*) AS n FROM activity").get()).toEqual({ n: 30_000 });
  });

  it("refuses a friend's library export instead of putting their notes over yours", async () => {
    seed([{ title: "Hades" }]);
    await author(1);
    const theirs = (await request(app).get("/api/library-export?format=csv&notes=1")).text;
    await request(app).patch("/api/games/1").send({ status: "playing", notes: "my notes" });

    for (const path of ["/api/import/preview", "/api/import"]) {
      const res = await request(app).post(path).send({ text: theirs });
      expect(res.status).toBe(400);
      expect(res.body.error).toMatch(/library export/);
    }
    const games = await request(app).get("/api/games");
    expect(games.body.games[0]).toMatchObject({ status: "playing", notes: "my notes" });
  });

  it("previews a restore without changing anything", async () => {
    seed([{ title: "Hades" }]);
    await author(1);
    const backup = (await request(app).get("/api/export")).text;
    await request(app).patch("/api/games/1").send({ notes: "changed since" });

    const res = await request(app).post("/api/import/preview").send({ text: backup });

    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      kind: "whatgamesnext-backup",
      unchanged: 0,
      notFound: [],
      games: [
        {
          title: "Hades",
          changes: [{ field: "notes", from: "changed since", to: "one more run" }],
        },
      ],
    });
    const games = await request(app).get("/api/games");
    expect(games.body.games[0].notes).toBe("changed since");
  });

  it("undoes a restore from the recovery file it saved", async () => {
    seed([{ title: "Hades" }]);
    await author(1);
    const backup = (await request(app).get("/api/export")).text;
    await request(app).patch("/api/games/1").send({ notes: "newer note" });

    const restored = await request(app).post("/api/import").send({ text: backup });
    expect(restored.body.recoveryFile).toMatch(/^before-restore-.*\.json$/);

    const undone = await request(app)
      .post("/api/import/undo")
      .send({ file: restored.body.recoveryFile });

    expect(undone.status).toBe(200);
    expect(undone.body.restored).toBe(1);
    const games = await request(app).get("/api/games");
    expect(games.body.games[0].notes).toBe("newer note");
  });

  it("refuses an apply whose preview is out of date, and sends the new one", async () => {
    seed([{ title: "Hades" }]);
    await author(1);
    const backup = (await request(app).get("/api/export")).text;
    await request(app).patch("/api/games/1").send({ notes: "changed since" });
    const preview = (await request(app).post("/api/import/preview").send({ text: backup })).body;
    await request(app).patch("/api/games/1").send({ notes: "changed again" });

    const res = await request(app)
      .post("/api/import")
      .send({ text: backup, fingerprint: preview.fingerprint });

    expect(res.status).toBe(409);
    expect(res.body.error).toMatch(/changed since that preview/);
    expect(res.body.preview.games[0].changes[0]).toMatchObject({ from: "changed again" });
    expect(res.body.preview.fingerprint).not.toBe(preview.fingerprint);
    const games = await request(app).get("/api/games");
    expect(games.body.games[0].notes).toBe("changed again");

    const retried = await request(app)
      .post("/api/import")
      .send({ text: backup, fingerprint: res.body.preview.fingerprint });
    expect(retried.status).toBe(200);
  });

  it("won't undo from a path", async () => {
    const res = await request(app).post("/api/import/undo").send({ file: "../games.db" });
    expect(res.status).toBe(400);
    expect((await request(app).post("/api/import/undo").send({})).status).toBe(400);
  });
});
