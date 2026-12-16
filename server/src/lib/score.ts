import type { GameRow } from "../db.js";
import { isSetAside } from "./feedback.js";
import {
  EMPTY_FAMILIARITY,
  fitsMood,
  MOOD_PHRASES,
  novelty,
  type Familiarity,
  type Mood,
} from "./mood.js";
import { tasteScore, EMPTY_PROFILE, type TasteProfile } from "./taste.js";
import {
  describeTime,
  fitsWithin,
  isDipFriendly,
  isUnstarted,
  pastEstimate,
  remainingHours,
  timeFit,
  type TimeMode,
} from "./time.js";

/**
 * Composite "play next" scoring and named recommendation modes.
 * All component scores are normalized to [0, 1] before weighting so the
 * weights are comparable.
 */

export interface Weights {
  rating: number; // how much critic/user rating matters
  unplayed: number; // bonus for games with little/no playtime
  lengthFit: number; // how well the game suits the time budget, per time mode (see time.ts)
  recency: number; // newer releases score higher
  taste: number; // match against the genres/tags you actually finish
}

export const DEFAULT_WEIGHTS: Weights = {
  rating: 1,
  unplayed: 0.8,
  lengthFit: 0.6,
  recency: 0.3,
  // On by default: with no history every game scores the same here, so it
  // contributes a constant and reorders nothing until there's something to learn.
  taste: 0.7,
};

/**
 * Best available rating on a 0–100 scale, or null when nothing is known.
 * Your own score wins where you've given one — you've played the thing, and a
 * critic hasn't played it *for you*.
 */
export function effectiveRating(g: GameRow): number | null {
  if (g.personal_rating != null) return g.personal_rating * 10; // stored 1–10
  // Metacritic first, then Steam's review share — the biggest crowd of players
  // anywhere — ahead of IGDB's critic average, the RAWG backup, and last
  // IGDB's own members, the smallest sample of the lot.
  if (g.metacritic != null) return g.metacritic;
  if (g.steam_review_pct != null) return g.steam_review_pct;
  if (g.igdb_critic_rating != null) return g.igdb_critic_rating;
  if (g.rawg_rating != null) return g.rawg_rating * 20; // RAWG is 0–5
  if (g.igdb_user_rating != null) return g.igdb_user_rating;
  return null;
}

function unplayedScore(minutes: number): number {
  // 1 for never touched, fading to 0 at ~20h of playtime.
  return Math.max(0, 1 - minutes / (20 * 60));
}

function recencyScore(releaseDate: string | null, now = new Date()): number {
  if (!releaseDate) return 0.5;
  const years = (now.getTime() - new Date(releaseDate).getTime()) / (365.25 * 24 * 3600 * 1000);
  if (!Number.isFinite(years)) return 0.5;
  return Math.max(0, 1 - years / 25); // 25-year-old game → 0
}

export type ScoreBreakdown = Record<keyof Weights, number>;

/** True when every weight is zero, i.e. nothing is left to rank on. */
export function allWeightsOff(weights: Weights): boolean {
  return (Object.keys(weights) as (keyof Weights)[]).every((k) => weights[k] === 0);
}

/**
 * Turning every slider to zero leaves nothing to rank on: each game scores 0,
 * the order is whatever the database returned, and Surprise me always lands on
 * the first row. Rather than serve that as if it meant something, rank on the
 * defaults — the route reports `weightsFallback` so the UI can say so.
 */
function usableWeights(weights: Weights): Weights {
  return allWeightsOff(weights) ? DEFAULT_WEIGHTS : weights;
}

function componentScores(
  g: GameRow,
  budgetHours: number | null,
  taste: TasteProfile,
  timeMode: TimeMode,
): ScoreBreakdown {
  const rating = effectiveRating(g);
  return {
    rating: rating != null ? rating / 100 : 0.4,
    unplayed: unplayedScore(g.playtime_minutes),
    lengthFit: timeFit(g, timeMode, budgetHours),
    recency: recencyScore(g.release_date),
    taste: tasteScore(g, taste),
  };
}

export function compositeScore(
  g: GameRow,
  weights: Weights = DEFAULT_WEIGHTS,
  budgetHours: number | null = null,
  taste: TasteProfile = EMPTY_PROFILE,
  timeMode: TimeMode = "finish-within",
): number {
  weights = usableWeights(weights);
  const scores = componentScores(g, budgetHours, taste, timeMode);
  const keys = Object.keys(scores) as (keyof Weights)[];
  const totalWeight = keys.reduce((a, k) => a + weights[k], 0);
  if (totalWeight === 0) return 0;
  return keys.reduce((a, k) => a + weights[k] * scores[k], 0) / totalWeight;
}

/**
 * Each component's share of the final composite score (fractions summing to 1),
 * so the UI can explain what drove a recommendation.
 */
export function scoreBreakdown(
  g: GameRow,
  weights: Weights = DEFAULT_WEIGHTS,
  budgetHours: number | null = null,
  taste: TasteProfile = EMPTY_PROFILE,
  timeMode: TimeMode = "finish-within",
): ScoreBreakdown | null {
  weights = usableWeights(weights);
  const scores = componentScores(g, budgetHours, taste, timeMode);
  const keys = Object.keys(scores) as (keyof Weights)[];
  const total = keys.reduce((a, k) => a + weights[k] * scores[k], 0);
  if (total <= 0) return null;
  const out = {} as ScoreBreakdown;
  for (const k of keys) out[k] = Math.round(((weights[k] * scores[k]) / total) * 100) / 100;
  return out;
}

export type RecommendMode =
  | "play-next"
  | "tonight"
  | "quick-wins"
  | "backlog-shame"
  | "hidden-gems"
  | "classics-missed"
  | "surprise";

export const RECOMMEND_MODES: RecommendMode[] = [
  "play-next",
  "tonight",
  "quick-wins",
  "backlog-shame",
  "hidden-gems",
  "classics-missed",
  "surprise",
];

export interface RecommendOptions {
  budgetHours?: number | null;
  /**
   * How to read the budget (see time.ts). Defaults to finish-within, which for
   * a game not yet started is the total-length fit this app always had.
   */
  timeMode?: TimeMode;
  weights?: Weights;
  /** Built from the whole library by the caller — see routes/recommend.ts. */
  taste?: TasteProfile;
  /**
   * Surprise me only: the game the last roll landed on. A reroll that hands back
   * the same game reads as a broken button, so it's left out whenever anything
   * else is available.
   */
  excludeId?: number | null;
  /** The clock snoozes are read against; tests pin it. */
  now?: Date;
  /** A hard filter on top of the mode (see mood.ts). */
  mood?: Mood | null;
  /**
   * What you usually play, for Something completely different. Built from the
   * whole library by the caller, like `taste`.
   */
  familiarity?: Familiarity;
}

/**
 * The floor for Quick Wins. Deliberately lower than backlog-shame's 80: that
 * mode is about games you *should* be embarrassed to have skipped, while this
 * one only needs to keep out the ones you'd regret the evening on. 70 is also
 * where Metacritic's own green band starts, which is the scale most of these
 * ratings arrive on.
 */
const QUICK_WIN_MIN_RATING = 70;

/** Quick wins' length cap when no budget is set: an evening or two's worth. */
const QUICK_WIN_DEFAULT_MAX_HOURS = 12;

/**
 * Stand-in rating for unrated Quick wins candidates, so they still get a score
 * and shorter ones still rank first among themselves. It no longer decides
 * where they sit against rated games: with length worth up to half a score, a
 * 1h unrated game at 40 would outscore a 12h game rated 70, so the mode ranks
 * every rated game first instead (see the sort below). Internal only: it must
 * never reach a reason string, where it would read as a real score.
 */
const QUICK_WIN_UNRATED_SCORE = 40;

interface Scored {
  game: GameRow;
  score: number;
  reason: string;
  breakdown?: ScoreBreakdown | null;
}

/**
 * The borrowed boost (session 8c). A disc at your place is on loan, so between
 * two games that are otherwise equal, the one you'll have to give back goes
 * first. It's a tie-breaker in the sort, not points on the score: any bonus
 * added to the score could beat a one-point rating difference once the rating
 * weight is turned down far enough, and the plan says it must never beat
 * mood, time fit or rating. Equal scores are common in practice: games not yet
 * enriched all score the same neutral values.
 */
const onLoan = (g: GameRow) => (g.ownership === "borrowed" ? 1 : 0);
const byScore = (a: Scored, b: Scored) => b.score - a.score || onLoan(b.game) - onLoan(a.game);

const DAY_MS = 86_400_000;
/** Under two weeks the disc is still fresh off the shelf; after that, say how long it's been. */
const FRESHLY_BORROWED_DAYS = 14;

/** Where a shelf disc is, for the end of a reason line; null for a game you own. */
export function shelfPhrase(g: GameRow, now: Date): string | null {
  if (g.ownership === "borrowable") return "on the borrowed shelf: needs collecting";
  if (g.ownership !== "borrowed") return null;
  const since = g.borrowed_at ? Date.parse(g.borrowed_at) : NaN;
  const days = Number.isNaN(since) ? 0 : Math.floor((now.getTime() - since) / DAY_MS);
  if (days < FRESHLY_BORROWED_DAYS) return "borrowed: ready to play";
  if (days < 60) return `borrowed ${Math.floor(days / 7)} weeks ago`;
  const months = Math.floor(days / 30);
  return `borrowed ${months} month${months === 1 ? "" : "s"} ago`;
}

/**
 * Everything any mode may offer. Snoozed and never-recommended games are left
 * out here, once, so no mode can forget to — including Surprise me, which
 * re-enters `recommend` with the same options.
 */
function playable(games: GameRow[], now: Date): GameRow[] {
  return games.filter(
    (g) => !g.hidden && g.status !== "finished" && g.status !== "abandoned" && !isSetAside(g, now),
  );
}

/**
 * Games the filters would offer that fit the mood. Exported so the route's
 * set-aside count is taken over the same games the mood leaves in.
 */
export function fitsMoodFilter(mood: Mood | null | undefined, familiarity: Familiarity) {
  return (g: GameRow) => !mood || fitsMood(g, mood, { rating: effectiveRating(g), familiarity });
}

export function recommend(
  games: GameRow[],
  mode: RecommendMode,
  opts: RecommendOptions = {},
): Scored[] {
  // Surprise me ranks through `recommend` itself, so its pick already carries
  // the shelf and the mood; doing it again would say each twice.
  if (mode === "surprise") return rank(games, mode, opts);
  const now = opts.now ?? new Date();
  const results = rank(games, mode, opts).map((r) => {
    const where = shelfPhrase(r.game, now);
    return where ? { ...r, reason: `${r.reason}, ${where}` } : r;
  });
  if (!opts.mood) return results;
  const mood = opts.mood;
  const phrased = results.map((r) => ({ ...r, reason: `${r.reason}, ${MOOD_PHRASES[mood]}` }));
  if (mood !== "different") return phrased;
  // "Completely different" is a question of degree, so it orders too: most
  // unfamiliar first, and the mode's own ranking among games equally novel
  // (sort is stable). Like Quick wins putting rated games first, this groups
  // rather than blends, because novelty and a score aren't on one scale.
  const familiarity = opts.familiarity ?? EMPTY_FAMILIARITY;
  const n = (r: Scored) => novelty(r.game, familiarity) ?? 0;
  return phrased.sort((a, b) => n(b) - n(a));
}

function rank(games: GameRow[], mode: RecommendMode, opts: RecommendOptions): Scored[] {
  const pool = playable(games, opts.now ?? new Date()).filter(
    fitsMoodFilter(opts.mood, opts.familiarity ?? EMPTY_FAMILIARITY),
  );
  const budget = opts.budgetHours ?? null;
  const weights = opts.weights ?? DEFAULT_WEIGHTS;
  const taste = opts.taste ?? EMPTY_PROFILE;
  const timeMode = opts.timeMode ?? "finish-within";
  // Tonight and Quick wins are about short stretches by definition, so "start
  // something long" has no meaning there; they read the budget as finish-within
  // instead, and the UI doesn't offer the option for them.
  const shortTimeMode: TimeMode = timeMode === "start-new" ? "finish-within" : timeMode;

  switch (mode) {
    case "play-next":
      return pool
        .filter((g) => timeMode !== "start-new" || isUnstarted(g))
        .map((g) => ({
          game: g,
          score: compositeScore(g, weights, budget, taste, timeMode),
          reason: describeComposite(g, budget, timeMode),
          breakdown: scoreBreakdown(g, weights, budget, taste, timeMode),
        }))
        .sort(byScore);

    // "I have two hours" is a different question from "what should I start".
    // These are games already under way, ranked by what's *left* rather than by
    // how good they are — that call was made when they were started.
    case "tonight":
      return pool
        .filter((g) => g.status === "playing")
        .map((g) => {
          const rating = effectiveRating(g);
          return {
            game: g,
            // Time fit dominates; rating only breaks ties. Past the estimate the
            // fit is neutral, not perfect: nobody knows what's left.
            score:
              timeFit(g, shortTimeMode, budget) * 0.8 + (rating != null ? rating / 100 : 0.5) * 0.2,
            reason: describeRemaining(g, shortTimeMode),
          };
        })
        .sort(byScore);

    // "Short and highly rated" is the promise, so a game already known to be
    // poorly reviewed doesn't belong here however short it is. An *unrated*
    // game does: without IGDB or RAWG set up almost nothing has a rating, and a hard
    // floor would empty the mode entirely. Unknowns score as
    // QUICK_WIN_UNRATED_SCORE and always sort beneath anything rated.
    case "quick-wins": {
      // A zero budget means "no budget", as it does in lengthFitScore. Play for
      // is a session, not a limit on the whole game, so it keeps the default
      // cap and ranks by how well each game suits the sitting instead.
      const maxHours =
        shortTimeMode === "finish-within" && budget != null && budget > 0
          ? budget
          : QUICK_WIN_DEFAULT_MAX_HOURS;
      // The length that has to fit. Finish within means what's *left*, the same
      // as everywhere else; past the estimate that's unknown, so the game can't
      // be promised to fit and stays out. Play for caps the whole game instead,
      // because the session decides how much of it gets played tonight.
      const lengthToFit = (g: GameRow) =>
        shortTimeMode === "finish-within" ? remainingHours(g) : g.hltb_main;
      return (
        pool
          .filter((g) => {
            const rating = effectiveRating(g);
            const length = lengthToFit(g);
            return (
              (rating == null || rating >= QUICK_WIN_MIN_RATING) &&
              length != null &&
              fitsWithin(length, maxHours) &&
              g.playtime_minutes < 120
            );
          })
          .map((g) => {
            const rating = effectiveRating(g);
            // Shorter is better, but measured against the cap the filter used, not
            // a fixed 40h: that went negative for anything longer, which flipped
            // the rating term so the *worse* game won. Relative to the cap the
            // factor stays in [0.5, 1], so length can halve a score but never
            // invert it, and a higher rating always wins at equal length.
            // min() keeps a length that fit only by HOURS_EPSILON from dipping
            // the factor a hair below 0.5.
            const shortness = 1 - (0.5 * Math.min(lengthToFit(g) ?? 0, maxHours)) / maxHours;
            // Play for: a game that suits the sitting (dip-in, or done in one go)
            // keeps its score; a story game too long for it can lose half. Like
            // shortness, this scales and never inverts, so ratings stay ordered.
            const sitting =
              shortTimeMode === "play-for" ? 0.5 + 0.5 * timeFit(g, "play-for", budget) : 1;
            const bits = [
              `${g.hltb_main}h main story`,
              rating != null ? `rated ${Math.round(rating)}` : "not rated yet",
            ];
            if (shortTimeMode === "play-for") {
              // Only the session verdicts; the length is already the first bit.
              const time = describeTime(g, "play-for", budget);
              if (time && !time.endsWith("main story")) bits.push(time);
            }
            return {
              game: g,
              rated: rating != null,
              score: ((rating ?? QUICK_WIN_UNRATED_SCORE) / 100) * shortness * sitting,
              reason: bits.join(", "),
            };
          })
          // Rated first, then by score within each group.
          .sort((a, b) => Number(b.rated) - Number(a.rated) || byScore(a, b))
          .map(({ rated: _rated, ...r }) => r)
      );
    }

    case "backlog-shame":
      return pool
        .filter((g) => {
          const rating = effectiveRating(g);
          return rating != null && rating >= 80 && g.playtime_minutes < 120;
        })
        .map((g) => {
          const rating = effectiveRating(g)!;
          return {
            game: g,
            score: rating / 100,
            reason: `rated ${Math.round(rating)} but you've played ${formatMinutes(g.playtime_minutes)}`,
          };
        })
        .sort(byScore);

    case "hidden-gems":
      return pool
        .filter(
          (g) =>
            g.steam_review_pct != null &&
            g.steam_review_pct >= 90 &&
            g.steam_review_count != null &&
            g.steam_review_count > 50 &&
            g.steam_review_count < 5000,
        )
        .map((g) => ({
          game: g,
          score: g.steam_review_pct! / 100,
          reason: `${g.steam_review_pct}% positive from only ${g.steam_review_count} reviews`,
        }))
        .sort(byScore);

    case "classics-missed":
      return pool
        .filter((g) => {
          const rating = effectiveRating(g);
          if (rating == null || rating < 85 || g.playtime_minutes >= 120) return false;
          if (!g.release_date) return false;
          const age =
            (Date.now() - new Date(g.release_date).getTime()) / (365.25 * 24 * 3600 * 1000);
          return age >= 8;
        })
        .map((g) => ({
          game: g,
          score: effectiveRating(g)! / 100,
          reason: `${new Date(g.release_date!).getFullYear()} classic rated ${Math.round(effectiveRating(g)!)}`,
        }))
        .sort(byScore);

    case "surprise": {
      // Weighted-random pick among the top composite candidates, leaving out
      // the previous pick unless it's the only one there is.
      const top = recommend(games, "play-next", opts).slice(0, 20);
      const others = top.filter((r) => r.game.id !== opts.excludeId);
      const ranked = others.length ? others : top;
      if (!ranked.length) return [];
      const pick = (r: Scored) => [{ ...r, reason: `surprise pick — ${r.reason}` }];
      const total = ranked.reduce((a, r) => a + r.score, 0);
      // Every candidate scoring 0 would make the roll 0 and always land on the
      // first; pick evenly instead.
      if (total <= 0) return pick(ranked[Math.floor(Math.random() * ranked.length)]);
      let roll = Math.random() * total;
      for (const r of ranked) {
        roll -= r.score;
        if (roll <= 0) return pick(r);
      }
      // Floating-point leftovers can carry the roll past the last candidate.
      return pick(ranked[ranked.length - 1]);
    }
  }
}

function describeRemaining(g: GameRow, timeMode: TimeMode): string {
  const played = formatMinutes(g.playtime_minutes);
  const dip = timeMode === "play-for" && isDipFriendly(g) ? ", good to dip into" : "";
  if (pastEstimate(g)) {
    return `${played} in, past the ${g.hltb_main}h estimate — time left unknown${dip}`;
  }
  const remaining = remainingHours(g);
  if (remaining == null) return `${played} in — main story length unknown${dip}`;
  const pct = g.progress_pct ?? Math.round((g.playtime_minutes / 60 / g.hltb_main!) * 100);
  return `about ${Math.round(remaining)}h left of ${g.hltb_main}h — ${pct}% through${dip}`;
}

function describeComposite(g: GameRow, budget: number | null, timeMode: TimeMode): string {
  const bits: string[] = [];
  const rating = effectiveRating(g);
  if (rating != null) bits.push(`rated ${Math.round(rating)}`);
  const time = describeTime(g, timeMode, budget);
  if (time) bits.push(time);
  if (g.progress_pct) bits.push(`${g.progress_pct}% through`);
  else if (g.playtime_minutes === 0) bits.push("never played");
  else if (g.playtime_minutes < 120) bits.push(`only ${formatMinutes(g.playtime_minutes)} played`);
  return bits.join(", ") || "in your backlog";
}

export function formatMinutes(minutes: number): string {
  if (minutes === 0) return "0h";
  if (minutes < 60) return `${minutes}m`;
  return `${Math.round(minutes / 6) / 10}h`;
}
