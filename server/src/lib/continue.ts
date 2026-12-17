import type { GameRow } from "../db.js";

/**
 * Which Continue playing group a game you're playing belongs in. Shared by the
 * Continue page (routes/library.ts) and the launch recap (lib/recap.ts), so a
 * game the recap calls stalled is one Continue lists as stalled.
 */

const DAY = 86_400_000;
/** Played within two weeks: still fresh. */
const RECENT = 14 * DAY;
/** Three months untouched: long enough that picking it up means relearning it. */
const STALLED = 90 * DAY;

export type ContinueActivity = "recent" | "ongoing" | "stalled";

export function continueActivity(
  g: Pick<GameRow, "last_played_at" | "recent_seen_at">,
  now: number,
): { activity: ContinueActivity; latest: number; undated: boolean } {
  const last = g.last_played_at ? Date.parse(g.last_played_at) : 0;
  const seen = g.recent_seen_at ? Date.parse(g.recent_seen_at) : 0;
  // A recent-list observation can supersede a stale date, but cannot supply a date itself.
  const undated = seen > 0 && last < seen - RECENT;
  const latest = undated ? seen : last;
  const activity =
    latest && now - latest <= RECENT
      ? "recent"
      : !undated && last && now - last >= STALLED
        ? "stalled"
        : "ongoing";
  return { activity, latest, undated };
}
