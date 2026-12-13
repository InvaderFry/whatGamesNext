import type { GameRow } from "../db.js";

/**
 * Per-recommendation feedback: the buttons on a recommendation card that say
 * "not this one" without lying about the game's status.
 *
 * Not tonight and Ask me later both snooze, by writing `snoozed_until`; Never
 * recommend sets `never_recommend`. Either keeps a game out of every recommend
 * mode while leaving it in the Library and Stats, which is what separates them
 * from Hide. More/Less like this are read by the taste model (lib/taste.ts).
 */

export const SNOOZE_PERIODS = ["tonight", "week", "month", "quarter"] as const;
export type SnoozePeriod = (typeof SNOOZE_PERIODS)[number];

/**
 * When an evening is over. 4am rather than midnight, so that "not tonight"
 * clicked at 11pm doesn't bring the game straight back an hour later in the
 * same session. A click after midnight is still the same night, so it ends at
 * 4am that morning.
 */
const NIGHT_ENDS_AT_HOUR = 4;

/**
 * Ask me later's choices, in days. A "month" is 30 days rather than a
 * calendar month: setMonth turns 31 January into 3 March, and nobody snoozing
 * a game cares which of those it is, only that it's roughly that long.
 */
const SNOOZE_DAYS: Record<Exclude<SnoozePeriod, "tonight">, number> = {
  week: 7,
  month: 30,
  quarter: 90,
};

/**
 * The moment a snooze ends. Worked out in the server's local time, which is
 * the user's: this binds to 127.0.0.1, so the browser and the server share a
 * clock. Days are added on the calendar, not as 24h blocks, so a snooze
 * across a daylight-saving change still ends at the same time of day.
 */
export function snoozeUntil(period: SnoozePeriod, now = new Date()): Date {
  const until = new Date(now);
  if (period === "tonight") {
    until.setHours(NIGHT_ENDS_AT_HOUR, 0, 0, 0);
    if (until <= now) until.setDate(until.getDate() + 1);
    return until;
  }
  until.setDate(until.getDate() + SNOOZE_DAYS[period]);
  return until;
}

/** True while feedback keeps a game out of the recommendations. */
export function isSetAside(
  g: Pick<GameRow, "snoozed_until" | "never_recommend">,
  now = new Date(),
): boolean {
  if (g.never_recommend) return true;
  // A snooze lapses by itself; nothing ever has to clear the column.
  return g.snoozed_until != null && new Date(g.snoozed_until) > now;
}

/**
 * The same test as `isSetAside`, in SQL, for the Library's "set aside" filter.
 * ISO timestamps in UTC compare correctly as text, and `snoozed_until` is only
 * ever written as one (here, or validated by restore).
 */
export const SET_ASIDE_SQL = "(never_recommend = 1 OR snoozed_until > @setAsideNow)";

export type TasteFeedback = "more" | "less";

/** How the feedback columns read over the API: words and a boolean, not 1/-1 and 0/1. */
export function feedbackForApi(g: Pick<GameRow, "never_recommend" | "taste_feedback">) {
  return {
    never_recommend: !!g.never_recommend,
    taste_feedback: (g.taste_feedback === 1
      ? "more"
      : g.taste_feedback === -1
        ? "less"
        : null) as TasteFeedback | null,
  };
}
