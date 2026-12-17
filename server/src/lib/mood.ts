import { gamePlayModes } from "./overrides.js";
import { isLocal, isOnline } from "./playModes.js";
import type { GameRow } from "../db.js";
import { fitsWithin, isDipFriendly, remainingHours } from "./time.js";

/**
 * "How do I feel tonight?" as a filter on top of a mode. One mood at a time,
 * and a hard filter rather than a score boost (the owner's call): picking
 * Relaxing should show relaxing games, not every game with the relaxing ones
 * nudged up a little.
 *
 * Everything here reads data the app already has — genres, tags, the
 * difficulty estimate, length — rather than inventing a per-game mood field.
 */
export type Mood =
  | "relaxing"
  | "story"
  | "challenging"
  | "mindless"
  | "explore"
  | "short"
  | "friends"
  | "friends-online"
  | "friends-local"
  | "different";

export const MOODS: Mood[] = [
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
];

/** What a reason string says about a game that fits the mood. */
export const MOOD_PHRASES: Record<Mood, string> = {
  relaxing: "relaxing",
  story: "story-driven",
  challenging: "a real challenge",
  mindless: "easy to switch off with",
  explore: "a world to explore",
  short: "short and satisfying",
  friends: "plays with friends",
  "friends-online": "plays online with friends",
  "friends-local": "plays with friends on one screen",
  different: "unlike what you usually play",
};

const set = (...words: string[]) => new Set(words.map((w) => w.toLowerCase()));

const RELAXING = set("relaxing", "cozy", "casual", "walking simulator", "farming sim");

/**
 * Tags that rule a game out of Relaxing whatever else it says. "Casual" sits on
 * plenty of hard games (Vampire Survivors is Casual *and* a roguelite, and fine;
 * a Casual souls-like is not), and a cozy horror game is still a horror game.
 */
const NEVER_RELAXING = set(
  "souls-like",
  "soulslike",
  "difficult",
  "survival horror",
  "horror",
  "bullet hell",
);

const STORY = set("story rich", "visual novel", "narrative", "detective", "choices matter");

/**
 * Roguelike is here and roguelite isn't: losing everything on death is the
 * challenge, whereas a roguelite's carried-over progress softens it. The same
 * split difficulty.ts makes (1 against 0.5).
 */
const CHALLENGING = set(
  "difficult",
  "souls-like",
  "soulslike",
  "precision",
  "bullet hell",
  "hardcore",
  "roguelike",
);

/**
 * Mindless means nothing to keep track of. A dip-in puzzle or mystery game
 * still wants your full attention, and a story wants you to remember it.
 */
const NOT_MINDLESS = set("story rich", "puzzle", "detective", "mystery");

const EXPLORE = set("open world", "exploration", "sandbox", "space", "metroidvania", "survival");

/** Relaxing at or below this difficulty; Challenging at or above the other. */
const GENTLE_DIFFICULTY = 2;
const HARD_DIFFICULTY = 4;
/** Mindless can be a little demanding, but not hard. */
const MINDLESS_MAX_DIFFICULTY = 3;

/**
 * Short and satisfying: an evening or two. Six hours is a long evening or a
 * weekend afternoon, and short of the 8h+ where Portal 2 and most action games
 * start — those are worth playing, but not what "short" promises.
 */
const SHORT_HOURS = 6;

/**
 * Satisfying means well liked. A notch above Quick wins' 70, because this mood
 * promises the game is *good* as well as short, and 75 is where Metacritic's
 * "generally favourable" band gets comfortable. Unrated games still get in,
 * for the reason Quick wins gives: without IGDB or RAWG set up almost nothing
 * has a rating.
 */
const SATISFYING_MIN_RATING = 75;

/**
 * A genre or tag counts as familiar once it's on this share of the games
 * you've actually played. A fixed count can't work at both ends: in a library
 * with four played games one is plenty, while across three hundred, one
 * "Action" game among them says nothing about what you usually play.
 */
const FAMILIAR_SHARE = 0.1;

/** The "barely played" line Quick wins and Backlog shame use. */
const PLAYED_MINUTES = 120;

export interface Familiarity {
  /** Played games carrying each genre or tag, keyed lowercase. */
  keys: Record<string, number>;
  /** How many games counted as played. */
  played: number;
}

export const EMPTY_FAMILIARITY: Familiarity = { keys: {}, played: 0 };

function list(json: string): string[] {
  try {
    const parsed: unknown = JSON.parse(json);
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
}

/** A game's genres and tags, lowercased, each once. */
function keysOf(g: GameRow): string[] {
  return [...new Set([...list(g.genres), ...list(g.tags)].map((k) => k.toLowerCase()))];
}

/**
 * What you usually play, from playtime: two hours or more, or a finish or
 * abandonment, which says you played it even when the store reports no
 * playtime (Epic, a manual import). Ratings and the taste model aren't used on
 * purpose: "different" means unlike what you *play*, not unlike what you like.
 */
export function computeFamiliarity(games: GameRow[]): Familiarity {
  const keys: Record<string, number> = {};
  let played = 0;
  for (const g of games) {
    const counts =
      g.playtime_minutes >= PLAYED_MINUTES || g.status === "finished" || g.status === "abandoned";
    if (!counts) continue;
    played++;
    for (const k of keysOf(g)) keys[k] = (keys[k] ?? 0) + 1;
  }
  return { keys, played };
}

/**
 * The share of a game's genres and tags that you've barely played, in [0, 1],
 * or null when it has none to judge by.
 */
export function novelty(g: GameRow, familiarity: Familiarity): number | null {
  const keys = keysOf(g);
  if (!keys.length) return null;
  const threshold = Math.max(1, familiarity.played * FAMILIAR_SHARE);
  const unfamiliar = keys.filter((k) => (familiarity.keys[k] ?? 0) < threshold).length;
  return unfamiliar / keys.length;
}

export interface MoodContext {
  /** The game's effective rating (score.ts), or null when unrated. */
  rating: number | null;
  familiarity: Familiarity;
}

function difficultyOf(g: GameRow): number | null {
  return g.difficulty_override ?? g.difficulty;
}

/**
 * Whether a game fits a mood. Every mood but Short and satisfying and Play
 * with friends reads genres and tags, and a game with none can't be judged, so
 * it's left out — the same as the genre filter would leave it out — rather
 * than guessed at. Play with friends reads play modes, which you can correct
 * on a game with no tags at all.
 */
export function fitsMood(g: GameRow, mood: Mood, ctx: MoodContext): boolean {
  if (mood === "short") {
    const left = remainingHours(g);
    return (
      left != null &&
      fitsWithin(left, SHORT_HOURS) &&
      (ctx.rating == null || ctx.rating >= SATISFYING_MIN_RATING)
    );
  }
  // Before the guard below: a play-mode correction is enough to judge by,
  // even on a game with no genres or tags at all.
  // Online and On one screen are Play with friends narrowed to what a label
  // says outright (playModes.ts); plain "Co-op" or "Multiplayer" fits neither.
  if (mood === "friends") return gamePlayModes(g).length > 0;
  if (mood === "friends-online") return gamePlayModes(g).some(isOnline);
  if (mood === "friends-local") return gamePlayModes(g).some(isLocal);
  const keys = keysOf(g);
  if (!keys.length) return false;
  const has = (words: Set<string>) => keys.some((k) => words.has(k));
  const difficulty = difficultyOf(g);

  switch (mood) {
    case "relaxing":
      if (has(NEVER_RELAXING)) return false;
      // A cozy tag counts unless your own override says it's hard.
      if (g.difficulty_override != null && g.difficulty_override > GENTLE_DIFFICULTY) return false;
      return has(RELAXING) || (difficulty != null && difficulty <= GENTLE_DIFFICULTY);
    case "story":
      return has(STORY);
    case "challenging":
      return has(CHALLENGING) || (difficulty != null && difficulty >= HARD_DIFFICULTY);
    case "mindless":
      return (
        isDipFriendly(g) === true &&
        !has(NOT_MINDLESS) &&
        (difficulty == null || difficulty <= MINDLESS_MAX_DIFFICULTY)
      );
    case "explore":
      return has(EXPLORE);
    case "different": {
      // A majority, not half: "Adventure" and "Indie" sit on half of any
      // library, and a game sharing half its labels with your usual fare is a
      // variation on it rather than something completely different.
      const n = novelty(g, ctx.familiarity);
      return n != null && n > 0.5;
    }
  }
}
