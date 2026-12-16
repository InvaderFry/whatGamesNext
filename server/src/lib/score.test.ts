import { describe, it, expect } from "vitest";
import { compositeScore, effectiveRating, recommend, scoreBreakdown } from "./score.js";
import type { GameRow } from "../db.js";

function game(overrides: Partial<GameRow>): GameRow {
  return {
    id: 1,
    title: "Test Game",
    normalized_title: "test game",
    store: "steam",
    steam_appid: null,
    epic_app_name: null,
    playtime_minutes: 0,
    metacritic: null,
    rawg_id: null,
    rawg_rating: null,
    steam_review_pct: null,
    steam_review_count: null,
    hltb_main: null,
    hltb_extra: null,
    hltb_completionist: null,
    difficulty: null,
    difficulty_override: null,
    genres: "[]",
    tags: "[]",
    release_date: null,
    cover_url: null,
    status: "unplayed",
    hidden: 0,
    enrich_status: "done",
    enrich_error: null,
    last_synced: null,
    ...overrides,
  };
}

describe("effectiveRating", () => {
  it("prefers metacritic, then steam, then IGDB critics, then rawg (scaled), then IGDB users", () => {
    const all = {
      metacritic: 90,
      steam_review_pct: 80,
      igdb_critic_rating: 70,
      rawg_rating: 3, // 60 once scaled
      igdb_user_rating: 50,
    };
    expect(effectiveRating(game(all))).toBe(90);
    expect(effectiveRating(game({ ...all, metacritic: null }))).toBe(80);
    expect(effectiveRating(game({ ...all, metacritic: null, steam_review_pct: null }))).toBe(70);
    expect(
      effectiveRating(
        game({ ...all, metacritic: null, steam_review_pct: null, igdb_critic_rating: null }),
      ),
    ).toBe(60);
    expect(effectiveRating(game({ igdb_user_rating: 50 }))).toBe(50);
    expect(effectiveRating(game({}))).toBeNull();
  });
});

describe("compositeScore", () => {
  it("scores an unplayed acclaimed game above a played mediocre one", () => {
    const acclaimed = game({ metacritic: 95, playtime_minutes: 0 });
    const mediocre = game({ metacritic: 60, playtime_minutes: 3000 });
    expect(compositeScore(acclaimed)).toBeGreaterThan(compositeScore(mediocre));
  });

  it("rewards games that fit the time budget", () => {
    const short = game({ metacritic: 85, hltb_main: 8 });
    const long = game({ metacritic: 85, hltb_main: 80 });
    expect(compositeScore(short, undefined, 10)).toBeGreaterThan(
      compositeScore(long, undefined, 10),
    );
  });
});

describe("recommend", () => {
  const library = [
    game({
      id: 1,
      title: "Acclaimed Unplayed",
      metacritic: 95,
      playtime_minutes: 0,
      hltb_main: 10,
      release_date: "2023-01-01",
    }),
    game({
      id: 2,
      title: "Old Classic",
      metacritic: 96,
      playtime_minutes: 0,
      hltb_main: 13,
      release_date: "2004-11-16",
    }),
    game({
      id: 3,
      title: "Hidden Gem",
      steam_review_pct: 95,
      steam_review_count: 800,
      playtime_minutes: 0,
      hltb_main: 6,
      release_date: "2022-01-01",
    }),
    game({ id: 4, title: "Already Finished", metacritic: 99, status: "finished" }),
    game({ id: 5, title: "Hidden Game", metacritic: 90, hidden: 1 }),
    game({
      id: 6,
      title: "Big Popular Game",
      steam_review_pct: 96,
      steam_review_count: 500000,
      playtime_minutes: 6000,
    }),
  ];

  it("excludes finished and hidden games from every mode", () => {
    for (const mode of [
      "play-next",
      "quick-wins",
      "backlog-shame",
      "hidden-gems",
      "classics-missed",
    ] as const) {
      const ids = recommend(library, mode).map((r) => r.game.id);
      expect(ids).not.toContain(4);
      expect(ids).not.toContain(5);
    }
  });

  it("quick-wins returns only short, barely-played games", () => {
    const results = recommend(library, "quick-wins", { budgetHours: 12 });
    expect(results.every((r) => (r.game.hltb_main ?? 99) <= 12)).toBe(true);
    expect(results.every((r) => r.game.playtime_minutes < 120)).toBe(true);
  });

  it("quick-wins drops a short game already known to be badly rated", () => {
    const panned = game({
      id: 7,
      title: "Short And Panned",
      metacritic: 41,
      playtime_minutes: 0,
      hltb_main: 3,
    });
    const ids = recommend([...library, panned], "quick-wins", { budgetHours: 12 }).map(
      (r) => r.game.id,
    );
    // Short is not enough — the mode promises "highly rated" too.
    expect(ids).not.toContain(7);
  });

  it("quick-wins keeps unrated games, since an unenriched library has nothing else", () => {
    const unrated = game({ id: 8, title: "No Rating Yet", playtime_minutes: 0, hltb_main: 4 });
    const results = recommend([unrated], "quick-wins", { budgetHours: 12 });
    expect(results.map((r) => r.game.id)).toEqual([8]);
  });

  it("hidden-gems requires high review pct and modest review counts", () => {
    const ids = recommend(library, "hidden-gems").map((r) => r.game.id);
    expect(ids).toEqual([3]);
  });

  it("classics-missed only returns old, acclaimed, unplayed games", () => {
    const ids = recommend(library, "classics-missed").map((r) => r.game.id);
    expect(ids).toEqual([2]);
  });

  it("surprise returns exactly one playable game", () => {
    const results = recommend(library, "surprise");
    expect(results).toHaveLength(1);
    expect([1, 2, 3, 6]).toContain(results[0].game.id);
  });

  it("surprise never repeats the pick it was asked to avoid when there's an alternative", () => {
    for (let i = 0; i < 50; i++) {
      const first = recommend(library, "surprise")[0].game.id;
      const next = recommend(library, "surprise", { excludeId: first });
      expect(next).toHaveLength(1);
      expect(next[0].game.id).not.toBe(first);
    }
  });

  it("surprise still returns the only candidate when there's nothing to swap it for", () => {
    const only = [game({ id: 9, title: "Only One", metacritic: 80 })];
    expect(recommend(only, "surprise", { excludeId: 9 }).map((r) => r.game.id)).toEqual([9]);
  });

  it("quick-wins never says an unrated game is rated 40", () => {
    const unrated = game({ id: 8, title: "No Rating Yet", playtime_minutes: 0, hltb_main: 4 });
    const [result] = recommend([unrated], "quick-wins", { budgetHours: 12 });
    expect(result.reason).not.toMatch(/rated 40/);
    expect(result.reason).toBe("4h main story, not rated yet");
  });
});

describe("scoring across time budgets", () => {
  // The review's reproduction: at a 60h budget a 50h game used to score
  // 1 - 50/40 < 0 in Quick wins, so the *better* game came out lower.
  it("quick-wins keeps scores positive past 40h, so the better game still wins", () => {
    const a = game({ id: 1, title: "Game A", metacritic: 70, hltb_main: 50 });
    const b = game({ id: 2, title: "Game B", metacritic: 95, hltb_main: 50 });
    const results = recommend([a, b], "quick-wins", { budgetHours: 60 });
    expect(results.map((r) => r.game.title)).toEqual(["Game B", "Game A"]);
    expect(results.every((r) => r.score > 0)).toBe(true);
  });

  for (const budget of [0.5, 1, 5, 60]) {
    // Every length that fits the budget, plus some that don't, for the modes
    // that rank on length.
    const lengths = [budget / 2, budget, budget * 2, budget * 4];
    for (const len of lengths) {
      it(`never ranks a lower rating above a higher one at the same length (${budget}h budget, ${len}h game)`, () => {
        const low = game({ id: 1, title: "Lower", metacritic: 72, hltb_main: len });
        const high = game({ id: 2, title: "Higher", metacritic: 94, hltb_main: len });
        for (const mode of ["play-next", "quick-wins"] as const) {
          const ranked = recommend([low, high], mode, { budgetHours: budget });
          if (ranked.length === 2)
            expect(
              ranked.map((r) => r.game.id),
              mode,
            ).toEqual([2, 1]);
        }
        const playing = { status: "playing" as const, playtime_minutes: 10 };
        const tonight = recommend(
          [
            { ...low, ...playing },
            { ...high, ...playing },
          ],
          "tonight",
          {
            budgetHours: budget,
          },
        );
        expect(tonight.map((r) => r.game.id)).toEqual([2, 1]);
      });
    }
  }
});

describe("quick-wins under finish-within", () => {
  it("fits on time left, so a game 90 minutes into a 2h story fits 30 minutes", () => {
    const started = game({
      id: 1,
      title: "Nearly Done",
      metacritic: 85,
      hltb_main: 2,
      playtime_minutes: 90,
    });
    const ids = recommend([started], "quick-wins", { budgetHours: 0.5, timeMode: "finish-within" });
    expect(ids.map((r) => r.game.id)).toEqual([1]);
  });

  it("leaves out a game played past its estimate, whose time left is unknown", () => {
    const overrun = game({
      id: 2,
      title: "Overrun",
      metacritic: 85,
      hltb_main: 0.5,
      playtime_minutes: 60,
    });
    expect(
      recommend([overrun], "quick-wins", { budgetHours: 0.5, timeMode: "finish-within" }),
    ).toEqual([]);
  });
});

describe("quick-wins with unrated games", () => {
  it("ranks every qualifying rated game above every unrated one, however short", () => {
    const unrated = game({ id: 1, title: "Unrated Short", hltb_main: 1 });
    const rated = game({ id: 2, title: "Rated 70 Long", metacritic: 70, hltb_main: 12 });
    const results = recommend([unrated, rated], "quick-wins");
    expect(results.map((r) => r.game.id)).toEqual([2, 1]);
  });

  it("still ranks shorter unrated games first among themselves", () => {
    const long = game({ id: 1, title: "Unrated Long", hltb_main: 10 });
    const short = game({ id: 2, title: "Unrated Short", hltb_main: 2 });
    expect(recommend([long, short], "quick-wins").map((r) => r.game.id)).toEqual([2, 1]);
  });
});

describe("all-zero weights", () => {
  const zero = { rating: 0, unplayed: 0, lengthFit: 0, recency: 0, taste: 0 };
  const low = game({ id: 1, title: "Lower", metacritic: 60, hltb_main: 10 });
  const high = game({ id: 2, title: "Higher", metacritic: 95, hltb_main: 10 });

  it("ranks with the default weights rather than scoring everything 0", () => {
    const results = recommend([low, high], "play-next", { weights: zero });
    expect(results.map((r) => r.game.id)).toEqual([2, 1]);
    for (const r of results) {
      expect(Number.isFinite(r.score)).toBe(true);
      expect(r.score).toBeGreaterThan(0);
    }
    expect(compositeScore(high, zero)).toBe(compositeScore(high));
  });

  it("still explains the score", () => {
    expect(scoreBreakdown(high, zero)).toEqual(scoreBreakdown(high));
  });

  it("lets surprise pick something other than the first game", () => {
    const picks = new Set<number>();
    for (let i = 0; i < 100; i++) {
      picks.add(recommend([low, high], "surprise", { weights: zero })[0].game.id);
    }
    expect(picks).toEqual(new Set([1, 2]));
  });
});

describe("recommendation feedback", () => {
  const now = new Date("2026-12-13T20:00:00Z");
  const library = [
    game({ id: 1, title: "Snoozed", metacritic: 95, snoozed_until: "2026-12-20T20:00:00.000Z" }),
    game({ id: 2, title: "Lapsed", metacritic: 90, snoozed_until: "2026-12-13T19:00:00.000Z" }),
    game({ id: 3, title: "Never", metacritic: 99, never_recommend: 1 }),
    game({ id: 4, title: "Ordinary", metacritic: 80 }),
  ];
  const modes = [
    "play-next",
    "quick-wins",
    "backlog-shame",
    "classics-missed",
    "surprise",
  ] as const;

  it.each(modes)("%s leaves out snoozed and never-recommended games", (mode) => {
    const shortAndOld = library.map((g) => ({
      ...g,
      hltb_main: 3,
      release_date: "2010-01-01",
    }));
    for (let i = 0; i < 10; i++) {
      const titles = recommend(shortAndOld, mode, { now }).map((r) => r.game.title);
      expect(titles).not.toContain("Snoozed");
      expect(titles).not.toContain("Never");
    }
  });

  it("offers a game again once its snooze has run out", () => {
    const titles = recommend(library, "play-next", { now }).map((r) => r.game.title);
    expect(titles).toEqual(["Lapsed", "Ordinary"]);
  });

  it("leaves set-aside games out of Tonight and Hidden gems too", () => {
    const underway = library.map((g) => ({
      ...g,
      status: "playing" as const,
      playtime_minutes: 300,
      steam_review_pct: 95,
      steam_review_count: 300,
    }));
    for (const mode of ["tonight", "hidden-gems"] as const) {
      const titles = recommend(underway, mode, { now }).map((r) => r.game.title);
      expect(titles.sort()).toEqual(["Lapsed", "Ordinary"]);
    }
  });
});

describe("the borrowed shelf in recommendations", () => {
  const NOW = new Date("2026-12-16T12:00:00Z");
  const daysAgo = (n: number) => new Date(NOW.getTime() - n * 86_400_000).toISOString();
  const disc = (id: number, extra: Partial<GameRow>) =>
    game({
      id,
      title: `Disc ${id}`,
      store: "shelf",
      platform: "wii",
      ownership: "borrowed",
      borrowed_at: daysAgo(3),
      ...extra,
    });

  it("lets a borrowed disc win an exact tie with a game you own", () => {
    const owned = game({ id: 1, title: "Owned", metacritic: 85, hltb_main: 10 });
    const borrowed = disc(2, { metacritic: 85, hltb_main: 10 });
    const ranked = recommend([owned, borrowed], "play-next", { budgetHours: 10, now: NOW });
    expect(ranked.map((r) => r.game.id)).toEqual([2, 1]);
  });

  it("never lets a borrowed disc beat a better time fit", () => {
    const owned = game({ id: 1, title: "Owned", metacritic: 85, hltb_main: 10 });
    const borrowed = disc(2, { metacritic: 85, hltb_main: 14 });
    const ranked = recommend([owned, borrowed], "play-next", { budgetHours: 10, now: NOW });
    expect(ranked.map((r) => r.game.id)).toEqual([1, 2]);
  });

  it("never lets a borrowed disc beat a better rating", () => {
    const owned = game({ id: 1, title: "Owned", metacritic: 86, hltb_main: 10 });
    const borrowed = disc(2, { metacritic: 85, hltb_main: 10 });
    for (const mode of ["play-next", "quick-wins", "backlog-shame"] as const) {
      const ranked = recommend([owned, borrowed], mode, { budgetHours: 10, now: NOW });
      expect(ranked.map((r) => r.game.id)).toEqual([1, 2]);
    }
  });

  it("never lets a borrowed disc beat a better fit in Tonight", () => {
    const owned = game({
      id: 1,
      status: "playing",
      metacritic: 80,
      hltb_main: 3,
      playtime_minutes: 60,
    });
    const borrowed = disc(2, {
      status: "playing",
      metacritic: 80,
      hltb_main: 5,
      playtime_minutes: 60,
    });
    const ranked = recommend([owned, borrowed], "tonight", { budgetHours: 2, now: NOW });
    expect(ranked.map((r) => r.game.id)).toEqual([1, 2]);
  });

  it("says where the disc is", () => {
    const games = [
      disc(1, { metacritic: 90, hltb_main: 10, borrowed_at: daysAgo(3) }),
      disc(2, { metacritic: 89, hltb_main: 10, borrowed_at: daysAgo(21) }),
      disc(3, { metacritic: 88, hltb_main: 10, borrowed_at: daysAgo(75) }),
      disc(4, { metacritic: 87, hltb_main: 10, ownership: "borrowable", borrowed_at: null }),
      game({ id: 5, metacritic: 86, hltb_main: 10 }),
    ];
    const reasons = recommend(games, "play-next", { budgetHours: 10, now: NOW }).map(
      (r) => r.reason,
    );
    expect(reasons[0]).toMatch(/, borrowed: ready to play$/);
    expect(reasons[1]).toMatch(/, borrowed 3 weeks ago$/);
    expect(reasons[2]).toMatch(/, borrowed 2 months ago$/);
    expect(reasons[3]).toMatch(/, on the borrowed shelf: needs collecting$/);
    expect(reasons[4]).not.toMatch(/borrow/);
  });

  it("puts the shelf before the mood, and says it once in Surprise me", () => {
    const relaxing = disc(1, {
      metacritic: 90,
      hltb_main: 4,
      tags: JSON.stringify(["Cozy"]),
    });
    const [r] = recommend([relaxing], "play-next", { now: NOW, mood: "relaxing" });
    expect(r.reason).toMatch(/, borrowed: ready to play, relaxing$/);
    const [s] = recommend([relaxing], "surprise", { now: NOW });
    expect(s.reason.match(/borrowed/g)).toHaveLength(1);
  });
});
