import { Router } from "express";
import { feedbackForApi, isSetAside } from "../lib/feedback.js";
import { listGames, PLATFORM_FILTERS, type PlatformFilter } from "../lib/library.js";
import { computeFamiliarity, MOODS, type Mood } from "../lib/mood.js";
import { boundedNumber } from "../lib/params.js";
import { computeTasteProfile } from "../lib/taste.js";
import { TIME_MODES, type TimeMode } from "../lib/time.js";
import {
  recommend,
  allWeightsOff,
  DEFAULT_WEIGHTS,
  effectiveRating,
  fitsMoodFilter,
  RECOMMEND_MODES,
  type RecommendMode,
  type Weights,
} from "../lib/score.js";
import type { GameRow } from "../db.js";
import { correctionsForApi, gamePlayModes } from "../lib/overrides.js";

export const recommendRouter = Router();

/**
 * Bounds for every number this route reads. The values are the ranges the
 * controls in `Recommend.tsx` actually offer, so the API accepts what the UI can
 * send and nothing stranger.
 */

/**
 * The time-budget slider runs 0.5–100 hours. Nothing on HowLongToBeat has a main
 * story anywhere near 1,000 hours, so past that the length-fit score can't move
 * — the cap is only here to keep the value finite and the sort meaningful.
 * `lengthFitScore` already reads 0 as "no budget", the same as null, so a zero
 * floor costs nothing.
 */
const BUDGET_BOUNDS = { min: 0, max: 1000, fallback: null };

/** The difficulty estimate is a 1–5 scale; nothing outside it means anything. */
const DIFFICULTY_BOUNDS = { min: 1, max: 5, fallback: null };

/**
 * Each weight slider is 0–2. Zero is the meaningful floor: it switches a
 * component off. Negative was the actual bug — it doesn't weaken a component,
 * it reverses it, so a negative rating weight ranks the worst-reviewed game in
 * the library first.
 */
const WEIGHT_BOUNDS = { min: 0, max: 2 };

/**
 * The UI never sends a limit and takes the default. 200 is past any plausible
 * page of recommendations and well short of serializing a 1,500-game library
 * into one response; the floor of 1 is what stops a negative limit turning
 * `slice(0, limit)` into "everything except the last few".
 */
const LIMIT_BOUNDS = { min: 1, max: 200, fallback: 25 };

/**
 * Surprise me's previous pick, sent back on a reroll. Any positive row id; an
 * unreadable one just means nothing is excluded.
 */
const EXCLUDE_BOUNDS = { min: 1, max: Number.MAX_SAFE_INTEGER, fallback: null };

/** The modes ranked by the composite score, the only ones the weights touch. */
const WEIGHTED_MODES: RecommendMode[] = ["play-next", "surprise"];

const MODES = RECOMMEND_MODES;

function toApi(g: GameRow) {
  return {
    ...g,
    genres: JSON.parse(g.genres) as string[],
    tags: JSON.parse(g.tags) as string[],
    hidden: !!g.hidden,
    ...feedbackForApi(g),
    effective_rating: effectiveRating(g),
    effective_difficulty: g.difficulty_override ?? g.difficulty,
    ...correctionsForApi(g),
  };
}

recommendRouter.get("/recommend", (req, res) => {
  const q = req.query;
  // The default applies only when a parameter is absent. A repeated one arrives
  // as an array, and treating that as "absent" let `?time=bogus&time=…` through
  // on the default; anything supplied has to be one valid string.
  const mode = (q.mode === undefined ? "play-next" : q.mode) as RecommendMode;
  if (!MODES.includes(mode)) {
    return res.status(400).json({ error: `mode must be one of: ${MODES.join(", ")}` });
  }
  // Absent means finish-within: the reading the budget always had for a game
  // not yet started, so an old bookmark or script ranks the way it used to.
  const timeMode = (q.time === undefined ? "finish-within" : q.time) as TimeMode;
  if (!TIME_MODES.includes(timeMode)) {
    return res.status(400).json({ error: `time must be one of: ${TIME_MODES.join(", ")}` });
  }
  // Empty means no mood, which is what the UI's "Any" sends.
  const mood = (q.mood === undefined || q.mood === "" ? null : q.mood) as Mood | null;
  if (mood !== null && !MOODS.includes(mood)) {
    return res.status(400).json({ error: `mood must be one of: ${MOODS.join(", ")}` });
  }
  // Start something new has no budget; one sent anyway is ignored rather than
  // left to leak into a reason string.
  const budgetHours = timeMode === "start-new" ? null : boundedNumber(q.budget, BUDGET_BOUNDS);

  const weights: Weights = { ...DEFAULT_WEIGHTS };
  for (const k of Object.keys(weights) as (keyof Weights)[]) {
    // Each weight falls back to its own default, so one unreadable slider value
    // doesn't drag the whole ranking to zero.
    weights[k] = boundedNumber(q[`w_${k}`], { ...WEIGHT_BOUNDS, fallback: DEFAULT_WEIGHTS[k] });
  }

  // Borrowable shelf games are only offered when the page's switch is on: a
  // disc at a friend's house is a different kind of evening from one already
  // here. Borrowed games are yours while they're here, so they're always in.
  const games = listGames({
    availability: q.shelf === "1" ? "all" : "mine",
    platform: PLATFORM_FILTERS.includes(q.platform as PlatformFilter)
      ? (q.platform as PlatformFilter)
      : undefined,
    genre: typeof q.genre === "string" ? q.genre : undefined,
    tag: typeof q.tag === "string" ? q.tag : undefined,
    maxDifficulty: boundedNumber(q.maxDifficulty, DIFFICULTY_BOUNDS) ?? undefined,
  });

  // Learned from the whole library, deliberately not from `games` above: that
  // list is already narrowed by the genre/tag/difficulty filters, so learning
  // taste from it would just reflect the filter back. Hidden and finished games
  // are evidence even though they're never recommended.
  const everything = listGames({ includeHidden: true });
  const taste = computeTasteProfile(everything);
  // Something completely different is measured against the same whole library.
  const familiarity = computeFamiliarity(everything);
  const inMood = fitsMoodFilter(mood, familiarity);

  // Games feedback is keeping out, among those the filters would otherwise
  // offer — so the page can say where a missing game went, and link to them.
  const now = new Date();
  const setAside = games.filter(
    (g) =>
      !g.hidden &&
      g.status !== "finished" &&
      g.status !== "abandoned" &&
      isSetAside(g, now) &&
      inMood(g),
  ).length;

  const limit = boundedNumber(q.limit, LIMIT_BOUNDS);
  const excludeId = boundedNumber(q.exclude, EXCLUDE_BOUNDS);
  const scored = recommend(games, mode, {
    budgetHours,
    timeMode,
    weights,
    taste,
    excludeId,
    now,
    mood,
    familiarity,
  });
  const results = scored.slice(0, limit);
  res.json({
    mode,
    mood,
    count: results.length,
    // Pre-slice, so callers can say how many games actually matched the filters
    // rather than just how many fit on the page.
    total: scored.length,
    // Every weight at zero ranks on the defaults instead (see score.ts); this
    // lets the UI say so rather than pretend the sliders did something. Modes
    // with a fixed ranking never read the weights, so nothing fell back there.
    weightsFallback: WEIGHTED_MODES.includes(mode) && allWeightsOff(weights),
    setAside,
    results: results.map((r) => ({
      score: Math.round(r.score * 1000) / 1000,
      reason: r.reason,
      breakdown: r.breakdown ?? null,
      game: toApi(r.game),
    })),
  });
});

/**
 * GET /api/recommend/together — every game you could play with a friend,
 * ranked like Play next, for the Friends page's Play together lists.
 *
 * Three things differ from /recommend on purpose (session 15):
 *
 * - **No page cap.** The browser intersects this with a friend's file, and a
 *   game you both own can rank far below the first page of your own picks;
 *   cutting it here would drop exactly the games Play together is for.
 * - **No parameters.** Nothing derived from the friend's file reaches the
 *   server: the matching happens in the tab, and this request is the same
 *   whoever the friend is.
 * - **Owned games go in with or without multiplayer labels.** A confirmed
 *   match unions both files' labels, so your untagged copy is online if your
 *   friend's says so. The server can't know which games those are without
 *   the friend's file, so it sends every owned game that could be played.
 *   Shelf discs only ever reach the local list, through their own labels, so
 *   only labelled ones are sent; borrowable ones included, for the local list
 *   to offer as "borrow first".
 * - **Your play-mode correction wins.** One corrected to none says
 *   single-player outright, unlike a game with no labels yet, so it stays out
 *   (lib/overrides.ts stores that as an empty list). Any other correction is
 *   flagged, so the browser doesn't add the friend's labels to it.
 *
 * Play together has no mood of its own, so the reasons don't say "plays with
 * friends" on every line; being on the list already says that.
 */
recommendRouter.get("/recommend/together", (_req, res) => {
  const games = listGames({ availability: "all" }).filter((g) => {
    const modes = gamePlayModes(g);
    if (g.play_modes_override != null && !modes.length) return false;
    return g.ownership === "owned" || modes.length > 0;
  });
  // Taste and familiarity come from the whole library, as on /recommend.
  const everything = listGames({ includeHidden: true });
  const scored = recommend(games, "play-next", {
    taste: computeTasteProfile(everything),
    familiarity: computeFamiliarity(everything),
    now: new Date(),
  });
  res.set("Cache-Control", "no-store");
  // Only what the lists show and match on. Most of a library comes back here,
  // and the full rows with score breakdowns ran to 2.2 MB for 1,500 games.
  res.json({
    total: scored.length,
    results: scored.map(({ score, reason, game: g }) => ({
      score: Math.round(score * 1000) / 1000,
      reason,
      game: {
        id: g.id,
        title: g.title,
        store: g.store,
        steam_appid: g.steam_appid,
        epic_app_name: g.epic_app_name,
        ownership: g.ownership,
        play_modes: gamePlayModes(g),
        play_modes_corrected: g.play_modes_override != null,
      },
    })),
  });
});
