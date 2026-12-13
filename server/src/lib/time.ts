import type { GameRow } from "../db.js";

/**
 * What a time budget means. "I have two hours" is three different questions,
 * and answering only one of them is how a 30-minute budget used to put a
 * 72-hour RPG at the top of Play next:
 *
 * - **play-for**: the time available right now. A session, not a commitment —
 *   so the question is whether the game is any good in a sitting that short.
 * - **finish-within**: complete something within N hours. Measured on what's
 *   *left*, so a game you're 37h into a 40h story fits a 5h budget.
 * - **start-new**: happy to commit to something long. No budget at all; longer
 *   unstarted games come first.
 */
export type TimeMode = "play-for" | "finish-within" | "start-new";

export const TIME_MODES: TimeMode[] = ["play-for", "finish-within", "start-new"];

/**
 * Tags and genres that mark a game as good to dip into: built from runs,
 * matches, levels or days rather than a story you have to keep in your head.
 * Matched case-insensitively against both genres and tags, because sources
 * disagree on which one "Card" or "Simulation" belongs to.
 *
 * Plain "Puzzle" is deliberately missing: in a library like the demo's it means
 * Portal 2, Obra Dinn and Lorelei, which are stories told in puzzles and as bad
 * to drop into for 20 minutes as any other story game.
 */
const DIP_IN_MARKERS = new Set(
  [
    "roguelike",
    "roguelite",
    "deckbuilding",
    "card",
    "arcade",
    "casual",
    "simulation",
    "farming sim",
    "sandbox",
    "survivors-like",
    "bullet hell",
    "racing",
    "sports",
    "fighting",
    "party",
    "rhythm",
    "score attack",
    "pvp",
  ].map((m) => m.toLowerCase()),
);

/**
 * Below this, a story game's session is mostly spent remembering where you
 * were. Two hours is an evening's sitting; past it, any game is fine to play
 * for that long and the session stops counting against it.
 */
const STORY_SITTING_HOURS = 2;

/**
 * Start something new: a main story this long or longer is the kind of
 * commitment the mode is for, and scores in full. 40h is past most action and
 * adventure games and short of the big RPGs, which is the split that matters.
 */
const LONG_GAME_HOURS = 40;

/**
 * Slack for comparing hours. Lengths arrive in tenths of an hour and playtime
 * in minutes, so 1.1h − 36m comes out as 0.5000000000000001h and missed a 30m
 * budget by a rounding error. A millionth of an hour (under 4ms) is far below
 * anything either source can express and far above float noise at these sizes.
 */
const HOURS_EPSILON = 1e-6;

/** True when `hours` fits within `budget`, allowing for float rounding. */
export function fitsWithin(hours: number, budget: number): boolean {
  return hours <= budget + HOURS_EPSILON;
}

function list(json: string): string[] {
  try {
    const parsed: unknown = JSON.parse(json);
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
}

/**
 * Hours of main story left, or null when that can't honestly be said: either
 * the length is unknown, or you've already played past it. The second used to
 * read as "0h left", which ranked a 66-hour Stardew save as the game closest to
 * done. A manual percentage takes precedence even past the estimate.
 */
export function remainingHours(g: GameRow): number | null {
  if (g.hltb_main == null) return null;
  if (g.progress_pct != null) return (g.hltb_main * (100 - g.progress_pct)) / 100;
  if (pastEstimate(g)) return null;
  return Math.max(0, g.hltb_main - g.playtime_minutes / 60);
}

/** True when the game has been played past its main-story estimate. */
export function pastEstimate(g: GameRow): boolean {
  return (
    g.progress_pct == null &&
    g.hltb_main != null &&
    !fitsWithin(g.playtime_minutes / 60, g.hltb_main)
  );
}

/**
 * Whether a game is good to dip into, from its genres and tags. Null when it
 * has neither: an unenriched game isn't a story game just because nothing says
 * it's a roguelike.
 */
export function isDipFriendly(g: GameRow): boolean | null {
  const markers = [...list(g.genres), ...list(g.tags)];
  if (!markers.length) return null;
  return markers.some((m) => DIP_IN_MARKERS.has(m.toLowerCase()));
}

/**
 * How well a length fits a budget: 1 when it fits, fading to 0 at three times
 * over. Null length or no budget is neutral.
 */
export function lengthFitScore(hours: number | null, budgetHours: number | null): number {
  if (hours == null || budgetHours == null || budgetHours <= 0) return 0.5;
  if (fitsWithin(hours, budgetHours)) return 1;
  const ratio = hours / budgetHours;
  return Math.max(0, 1 - (ratio - 1) / 2); // 3x over budget → 0
}

/** Play for: is a sitting this long a good way to spend time on this game? */
function sessionFit(g: GameRow, sessionHours: number | null): number {
  if (sessionHours == null || sessionHours <= 0) return 0.5;
  const left = remainingHours(g);
  if (left != null && fitsWithin(left, sessionHours)) return 1; // done in one sitting
  const dip = isDipFriendly(g);
  if (dip === true) return 1;
  if (dip === null) return 0.5;
  return Math.min(1, sessionHours / STORY_SITTING_HOURS);
}

/** Start something new: longer is better, up to LONG_GAME_HOURS. */
function commitmentFit(g: GameRow): number {
  if (g.hltb_main == null) return 0.5;
  return Math.min(1, g.hltb_main / LONG_GAME_HOURS);
}

/** The time component of a score, in [0, 1], for the given mode and budget. */
export function timeFit(g: GameRow, mode: TimeMode, budgetHours: number | null): number {
  switch (mode) {
    case "play-for":
      return sessionFit(g, budgetHours);
    case "finish-within":
      return lengthFitScore(remainingHours(g), budgetHours);
    case "start-new":
      return commitmentFit(g);
  }
}

/**
 * Start something new only considers games not yet under way. Two hours is the
 * same "barely played" line Quick wins and Backlog shame use.
 */
export function isUnstarted(g: GameRow): boolean {
  return g.status !== "playing" && g.playtime_minutes < 120;
}

/**
 * The short phrase a reason string uses for the time side of a pick, or null
 * when there's nothing worth saying.
 */
export function describeTime(
  g: GameRow,
  mode: TimeMode,
  budgetHours: number | null,
): string | null {
  const left = remainingHours(g);
  if (pastEstimate(g)) return `past the ${g.hltb_main}h estimate — time left unknown`;
  switch (mode) {
    case "play-for":
      if (budgetHours && left != null && fitsWithin(left, budgetHours)) {
        return "done in one sitting";
      }
      if (isDipFriendly(g)) return "good to dip into";
      return g.hltb_main != null ? `${g.hltb_main}h main story` : null;
    case "finish-within": {
      if (left == null) return null;
      const started = g.hltb_main != null && left < g.hltb_main;
      const amount = started ? `about ${Math.round(left * 10) / 10}h left` : `${g.hltb_main}h`;
      if (budgetHours && fitsWithin(left, budgetHours)) return `${amount} — fits your budget`;
      return started ? amount : `${g.hltb_main}h main story`;
    }
    case "start-new":
      if (g.hltb_main == null) return null;
      return g.hltb_main >= LONG_GAME_HOURS / 2
        ? `${g.hltb_main}h — one to sink into`
        : `${g.hltb_main}h main story`;
  }
}
