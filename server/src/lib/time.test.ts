import { describe, expect, it } from "vitest";
import { describeTime, isDipFriendly, remainingHours, timeFit } from "./time.js";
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

describe("remainingHours", () => {
  it("is the main story minus what you've played", () => {
    expect(remainingHours(game({ hltb_main: 20, playtime_minutes: 300 }))).toBe(15);
  });

  it("is unknown once you've played past the estimate, not zero", () => {
    // Stardew in the demo: 66.7h played of a 52h main story. Saying "0h left"
    // ranked it as the game closest to done.
    expect(remainingHours(game({ hltb_main: 52, playtime_minutes: 4000 }))).toBeNull();
  });

  it("is unknown when the length is", () => {
    expect(remainingHours(game({ playtime_minutes: 60 }))).toBeNull();
  });
});

describe("isDipFriendly", () => {
  it("recognises session-based games by tag or genre, in any case", () => {
    expect(isDipFriendly(game({ tags: JSON.stringify(["Roguelite"]) }))).toBe(true);
    expect(isDipFriendly(game({ genres: JSON.stringify(["Card"]) }))).toBe(true);
    expect(isDipFriendly(game({ tags: JSON.stringify(["farming sim"]) }))).toBe(true);
  });

  it("says no for a story game it knows something about", () => {
    const story = game({ genres: JSON.stringify(["RPG"]), tags: JSON.stringify(["Story Rich"]) });
    expect(isDipFriendly(story)).toBe(false);
  });

  it("doesn't guess when it knows no genres or tags at all", () => {
    expect(isDipFriendly(game({}))).toBeNull();
  });
});

describe("timeFit", () => {
  const roguelite = game({ hltb_main: 21, tags: JSON.stringify(["Roguelite"]) });
  const epic = game({ hltb_main: 72, genres: JSON.stringify(["RPG"]) });
  const tiny = game({ hltb_main: 0.4, genres: JSON.stringify(["Adventure"]) });
  const unknown = game({});

  describe("play for", () => {
    it("rates a dip-in game above a long story game for a short session", () => {
      expect(timeFit(roguelite, "play-for", 0.5)).toBe(1);
      expect(timeFit(epic, "play-for", 0.5)).toBeLessThan(0.5);
    });

    it("counts a game you can finish in the sitting as a perfect fit", () => {
      expect(timeFit(tiny, "play-for", 0.5)).toBe(1);
    });

    it("stops penalising story games once the session is long enough", () => {
      expect(timeFit(epic, "play-for", 0.5)).toBeLessThan(timeFit(epic, "play-for", 1));
      expect(timeFit(epic, "play-for", 3)).toBe(1);
    });

    it("stays neutral about a game it knows nothing about", () => {
      expect(timeFit(unknown, "play-for", 0.5)).toBe(0.5);
    });
  });

  describe("finish within", () => {
    it("fits on what's left, not on total length", () => {
      const nearlyDone = game({ hltb_main: 40, playtime_minutes: 37 * 60 });
      expect(timeFit(nearlyDone, "finish-within", 5)).toBe(1);
      expect(timeFit(epic, "finish-within", 5)).toBe(0);
    });

    it("is neutral, not perfect, for a game past its estimate", () => {
      const past = game({ hltb_main: 52, playtime_minutes: 4000 });
      expect(timeFit(past, "finish-within", 0.5)).toBe(0.5);
    });
  });

  describe("start something new", () => {
    it("prefers longer games, and ignores the budget", () => {
      expect(timeFit(epic, "start-new", null)).toBe(1);
      expect(timeFit(tiny, "start-new", null)).toBeLessThan(0.1);
      expect(timeFit(epic, "start-new", 0.5)).toBe(timeFit(epic, "start-new", null));
    });

    it("stays neutral about an unknown length", () => {
      expect(timeFit(unknown, "start-new", null)).toBe(0.5);
    });
  });
});

describe("fitting exactly", () => {
  // 1.1h − 36m is 0.5000000000000001h in floating point, which used to miss a
  // 30-minute budget by a rounding error and drop the fit from 1 to 0.25.
  const exact = game({
    hltb_main: 1.1,
    playtime_minutes: 36,
    genres: JSON.stringify(["Adventure"]),
  });

  it("counts a game with exactly the session left as done in one sitting", () => {
    expect(timeFit(exact, "play-for", 0.5)).toBe(1);
    expect(describeTime(exact, "play-for", 0.5)).toBe("done in one sitting");
  });

  it("counts it as fitting a finish-within budget too", () => {
    expect(timeFit(exact, "finish-within", 0.5)).toBe(1);
    expect(describeTime(exact, "finish-within", 0.5)).toMatch(/fits your budget/);
  });

  it("doesn't call a game finished to the minute 'past the estimate'", () => {
    const done = game({ hltb_main: 1.1, playtime_minutes: 66 });
    expect(remainingHours(done)).toBe(0);
  });
});
