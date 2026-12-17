import { describe, expect, it } from "vitest";
import { computeFamiliarity, fitsMood, MOODS, novelty, type Mood } from "./mood.js";
import { EMPTY_FAMILIARITY } from "./mood.js";
import type { GameRow } from "../db.js";

function game(
  over: Partial<Omit<GameRow, "genres" | "tags">> & {
    genres?: string[];
    tags?: string[];
  },
): GameRow {
  const { genres = [], tags = [], ...rest } = over;
  return {
    id: 1,
    title: "Test Game",
    normalized_title: "test game",
    store: "steam",
    steam_appid: null,
    epic_app_name: null,
    playtime_minutes: 0,
    metacritic: null,
    igdb_critic_rating: null,
    igdb_user_rating: null,
    igdb_id: null,
    steam_link_appid: null,
    rawg_id: null,
    rawg_rating: null,
    steam_review_pct: null,
    steam_review_count: null,
    hltb_main: null,
    hltb_extra: null,
    hltb_completionist: null,
    difficulty: null,
    difficulty_override: null,
    genres: JSON.stringify(genres),
    tags: JSON.stringify(tags),
    release_date: null,
    cover_url: null,
    status: "unplayed",
    hidden: 0,
    enrich_status: "done",
    enrich_error: null,
    last_synced: null,
    status_changed_at: null,
    finished_at: null,
    queue_position: null,
    personal_rating: null,
    notes: null,
    snoozed_until: null,
    never_recommend: 0,
    taste_feedback: null,
    ...rest,
  };
}

const fits = (g: GameRow, mood: Mood, rating: number | null = null) =>
  fitsMood(g, mood, { rating, familiarity: EMPTY_FAMILIARITY });

describe("moods", () => {
  it("lists the eight moods from the plan, and Play with friends' two narrower ways", () => {
    expect(MOODS).toEqual([
      "relaxing",
      "story",
      "challenging",
      "mindless",
      "explore",
      "short",
      "friends",
      "friends-online",
      "friends-local",
      "different",
    ]);
  });

  it("can't judge a game with no genres or tags, so leaves it out of tag-based moods", () => {
    const bare = game({ difficulty: 1, hltb_main: 3 });
    for (const mood of [
      "relaxing",
      "story",
      "challenging",
      "mindless",
      "explore",
      "friends",
      "friends-online",
      "friends-local",
    ]) {
      expect(fits(bare, mood as Mood)).toBe(false);
    }
  });

  describe("Relaxing", () => {
    it("takes a cozy tag or a gentle difficulty", () => {
      expect(fits(game({ tags: ["Cozy"] }), "relaxing")).toBe(true);
      expect(fits(game({ tags: ["walking simulator"] }), "relaxing")).toBe(true);
      expect(fits(game({ genres: ["Puzzle"], difficulty: 2 }), "relaxing")).toBe(true);
      expect(fits(game({ genres: ["Puzzle"], difficulty: 3 }), "relaxing")).toBe(false);
    });

    it("reads your difficulty override over the estimate", () => {
      expect(
        fits(game({ genres: ["Puzzle"], difficulty: 2, difficulty_override: 4 }), "relaxing"),
      ).toBe(false);
    });

    it("never offers a souls-like or a horror game, whatever else it says", () => {
      expect(fits(game({ tags: ["Casual", "Difficult"] }), "relaxing")).toBe(false);
      expect(fits(game({ tags: ["Cozy", "Horror"], difficulty: 1 }), "relaxing")).toBe(false);
      expect(fits(game({ tags: ["Relaxing", "Survival Horror"] }), "relaxing")).toBe(false);
    });
  });

  it("Story-driven takes story tags", () => {
    expect(fits(game({ tags: ["Story Rich"] }), "story")).toBe(true);
    expect(fits(game({ tags: ["Visual Novel"] }), "story")).toBe(true);
    expect(fits(game({ tags: ["Choices Matter"] }), "story")).toBe(true);
    expect(fits(game({ tags: ["Roguelite"] }), "story")).toBe(false);
  });

  it("Challenging takes a hard difficulty or a hard tag", () => {
    expect(fits(game({ genres: ["Action"], difficulty: 4 }), "challenging")).toBe(true);
    expect(fits(game({ tags: ["Souls-like"] }), "challenging")).toBe(true);
    expect(fits(game({ tags: ["Roguelike"] }), "challenging")).toBe(true);
    expect(fits(game({ genres: ["Action"], difficulty: 3 }), "challenging")).toBe(false);
  });

  describe("Mindless", () => {
    it("is a dip-in game that isn't hard and asks you to follow nothing", () => {
      expect(fits(game({ tags: ["Roguelite", "Casual"], difficulty: 2 }), "mindless")).toBe(true);
      expect(fits(game({ tags: ["Farming Sim"] }), "mindless")).toBe(true);
    });

    it("leaves out hard, story and puzzle games even when they're dip-in", () => {
      expect(fits(game({ tags: ["Roguelite"], difficulty: 4 }), "mindless")).toBe(false);
      expect(fits(game({ tags: ["Roguelite", "Story Rich"] }), "mindless")).toBe(false);
      expect(fits(game({ genres: ["Card", "Puzzle"] }), "mindless")).toBe(false);
      expect(fits(game({ tags: ["Casual", "Mystery"] }), "mindless")).toBe(false);
    });

    it("needs the game to be dip-in at all", () => {
      expect(fits(game({ genres: ["Adventure"], difficulty: 1 }), "mindless")).toBe(false);
    });
  });

  it("Explore a world takes open-world and exploration tags", () => {
    expect(fits(game({ tags: ["Open World"] }), "explore")).toBe(true);
    expect(fits(game({ tags: ["Exploration"] }), "explore")).toBe(true);
    expect(fits(game({ genres: ["Metroidvania"] }), "explore")).toBe(true);
    expect(fits(game({ tags: ["Linear"] }), "explore")).toBe(false);
  });

  describe("Short and satisfying", () => {
    it("is six hours or less left and well rated", () => {
      expect(fits(game({ hltb_main: 6 }), "short", 80)).toBe(true);
      expect(fits(game({ hltb_main: 6.5 }), "short", 80)).toBe(false);
      expect(fits(game({ hltb_main: 3 }), "short", 74)).toBe(false);
    });

    it("lets an unrated game in, as Quick wins does", () => {
      expect(fits(game({ hltb_main: 3 }), "short", null)).toBe(true);
    });

    it("counts what's left of a game under way", () => {
      expect(fits(game({ hltb_main: 10, playtime_minutes: 300 }), "short", 90)).toBe(true);
    });

    it("leaves out a game of unknown length, or one played past its estimate", () => {
      expect(fits(game({ tags: ["Short"] }), "short", 90)).toBe(false);
      expect(fits(game({ hltb_main: 4, playtime_minutes: 600 }), "short", 90)).toBe(false);
    });
  });

  it("Play with friends takes co-op and multiplayer tags", () => {
    expect(fits(game({ tags: ["Co-op"] }), "friends")).toBe(true);
    expect(fits(game({ tags: ["Online Co-Op"] }), "friends")).toBe(true);
    expect(fits(game({ tags: ["Split Screen"] }), "friends")).toBe(true);
    expect(fits(game({ tags: ["Singleplayer"] }), "friends")).toBe(false);
  });

  it("Online and On one screen take only games whose labels say so", () => {
    const online = (tags: string[]) => fits(game({ tags }), "friends-online");
    const local = (tags: string[]) => fits(game({ tags }), "friends-local");
    // Split screen alone is local and never online.
    expect(online(["Split Screen"])).toBe(false);
    expect(local(["Split Screen"])).toBe(true);
    // Plain co-op and multiplayer can't say which, so they stay under Any way.
    for (const tags of [["Co-op"], ["Co-operative"], ["Multiplayer"], ["LAN Co-op"]]) {
      expect(online(tags), tags[0]).toBe(false);
      expect(local(tags), tags[0]).toBe(false);
      expect(fits(game({ tags }), "friends"), tags[0]).toBe(true);
    }
    expect(online(["Online Co-Op"])).toBe(true);
    expect(online(["Online PvP"])).toBe(true);
    expect(online(["Massively Multiplayer"])).toBe(true);
    expect(local(["Shared/Split Screen Co-op"])).toBe(true);
    expect(local(["Local Co-Op"])).toBe(true);
    expect(local(["Online Co-op"])).toBe(false);
  });

  it("never reads online or local from the platform", () => {
    const wii = game({ tags: ["Co-op"], platform: "wii" } as Partial<GameRow>);
    expect(fits(wii, "friends-local")).toBe(false);
    expect(fits(wii, "friends-online")).toBe(false);
  });

  it("Online and On one screen follow a play-mode correction", () => {
    const corrected = game({
      tags: ["Co-op"],
      play_modes_override: JSON.stringify(["Local Co-op"]),
    } as Partial<GameRow>);
    expect(fits(corrected, "friends-local")).toBe(true);
    expect(fits(corrected, "friends-online")).toBe(false);
  });
});

describe("Something completely different", () => {
  // What the owner has actually played: two RPGs with a couple of hours each.
  const history = [
    game({ id: 10, genres: ["RPG"], tags: ["Story Rich"], playtime_minutes: 300 }),
    game({ id: 11, genres: ["RPG"], tags: ["Fantasy"], playtime_minutes: 600 }),
    // Barely touched, so it doesn't make Platformer familiar.
    game({ id: 12, genres: ["Platformer"], playtime_minutes: 30 }),
  ];
  const familiarity = computeFamiliarity(history);
  const different = (g: GameRow) => fitsMood(g, "different", { rating: null, familiarity });

  it("learns familiarity from games with two hours or more, or a finish", () => {
    expect(familiarity.keys.rpg).toBe(2);
    expect(familiarity.keys.platformer).toBeUndefined();
    const finished = computeFamiliarity([
      game({ genres: ["Puzzle"], status: "finished", playtime_minutes: 0 }),
    ]);
    expect(finished.keys.puzzle).toBe(1);
  });

  it("keeps games where most genres and tags are ones you've barely played", () => {
    expect(different(game({ genres: ["Platformer"], tags: ["Precision"] }))).toBe(true);
    expect(different(game({ genres: ["RPG"], tags: ["Story Rich", "Turn-Based"] }))).toBe(false);
  });

  it("needs a majority: half unfamiliar is not enough", () => {
    expect(different(game({ genres: ["RPG", "Puzzle"] }))).toBe(false);
    expect(different(game({ genres: ["RPG", "Puzzle"], tags: ["Surreal"] }))).toBe(true);
  });

  it("scores novelty as the unfamiliar share, null with nothing to go on", () => {
    expect(novelty(game({ genres: ["RPG", "Puzzle"] }), familiarity)).toBe(0.5);
    expect(novelty(game({}), familiarity)).toBeNull();
  });

  it("with no playtime at all, everything is different", () => {
    expect(
      fitsMood(game({ genres: ["RPG"] }), "different", {
        rating: null,
        familiarity: computeFamiliarity([]),
      }),
    ).toBe(true);
  });

  it("in a big library, a genre needs a tenth of your played games to count as familiar", () => {
    // 20 played games: 19 RPGs and one puzzle game. One puzzle game in twenty
    // isn't what you usually play, so a puzzle game is still different.
    const big = [
      ...Array.from({ length: 19 }, (_, i) =>
        game({ id: 100 + i, genres: ["RPG"], playtime_minutes: 600 }),
      ),
      game({ id: 200, genres: ["Puzzle"], playtime_minutes: 600 }),
    ];
    const fam = computeFamiliarity(big);
    expect(
      fitsMood(game({ genres: ["Puzzle"] }), "different", { rating: null, familiarity: fam }),
    ).toBe(true);
    expect(
      fitsMood(game({ genres: ["RPG"] }), "different", { rating: null, familiarity: fam }),
    ).toBe(false);
  });
});

it("recognizes the Steam and IGDB multiplayer spellings in Play with friends", () => {
  for (const tag of [
    "Co-operative",
    "Multi-player",
    "LAN Co-op",
    "Shared/Split Screen PvP",
    "Shared/Split Screen Co-op",
    "Battle Royale",
  ]) {
    expect(fits(game({ tags: [tag] }), "friends"), tag).toBe(true);
  }
});
