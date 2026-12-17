import { getDb, type Platform } from "../db.js";
import { continueActivity } from "./continue.js";
import { GAME_KEY_SQL } from "./history.js";
import { listGames, MINE_SQL } from "./library.js";
import { computeFamiliarity } from "./mood.js";
import { recommend } from "./score.js";
import { computeTasteProfile } from "./taste.js";

/**
 * Since you were last here (docs/plans/2026-12-work-plan.md, session 17): the
 * weekly digest idea, shown on launch, because nothing runs in the background
 * to send one.
 *
 * **A visit** is when a recap was last shown, stored on the server rather
 * than in the tab, so a second tab or another device opened
 * within the gap doesn't show it again. Opening the app without a recap being
 * due doesn't move it: someone who opens the app every evening still gets one
 * a week, covering the week. That's the digest the idea started from; moving
 * it on every launch would mean a daily user never sees one.
 *
 * Deciding and recording happen in one transaction, so two tabs opened at
 * once can't both get it. A dismissal is recorded but doesn't move the
 * visit (see dismissRecap).
 */

const VISIT_KEY = "recap_visit";
const DISMISSED_KEY = "recap_dismissed";
const GAP_KEY = "recap_gap_days";

/**
 * The gaps Settings offers, in days; 0 turns the recap off. A week is the
 * default because it's the digest's natural period. Under three days there's
 * rarely enough played to recap, and past a fortnight the recap is mostly
 * about games you've forgotten.
 */
export const RECAP_GAPS = [0, 3, 7, 14] as const;
export type RecapGap = (typeof RECAP_GAPS)[number];
export const DEFAULT_RECAP_GAP: RecapGap = 7;

/** The Recommend page's opening budget, in hours; keep the two in step. */
const RECOMMEND_PAGE_BUDGET = 20;

/** Lines per list: a recap is a glance, and History has the rest. */
const RECAP_ROWS = 5;

const DAY = 86_400_000;

export interface Recap {
  /** The visit this recaps from. */
  since: string;
  /**
   * When this recap was shown: the next one's `since`, and what a
   * dismissal names so a stale tab can't dismiss a newer recap.
   */
  shownAt: string;
  /** Minutes the syncs since the visit saw, over every game. */
  minutes: number;
  /** How many games those minutes were on; `played` lists the top few. */
  gamesPlayed: number;
  played: {
    /** Tells games apart, an unlinked entry's included (GAME_KEY_SQL). */
    key: string;
    game_id: number | null;
    title: string;
    platform: Platform;
    minutes: number;
    /**
     * The sync before the first one that saw these hours; null if not known
     * for every entry, since a range that left one out would exclude its hours.
     */
    from: string | null;
    /** The last sync that saw them. */
    to: string;
  }[];
  /**
   * The earliest the counted hours can have been played. A sync after the
   * visit reports everything since the sync before it, which may come before
   * the visit; the card says so rather than claiming it all for this stretch.
   */
  earliest: string | null;
  finished: { id: number; title: string; platform: Platform; finished_at: string }[];
  /** The stalled game you played most recently: the easiest one to pick back up. */
  stalled: { id: number; title: string; last_played_at: string; days: number } | null;
  /** The first card the Recommend page opens on. */
  pick: { id: number; title: string; reason: string } | null;
}

function meta(key: string): string | null {
  const row = getDb().prepare("SELECT value FROM sync_meta WHERE key = ?").get(key) as
    { value: string } | undefined;
  return row?.value ?? null;
}

function setMeta(key: string, value: string): void {
  getDb()
    .prepare(
      `INSERT INTO sync_meta (key, value) VALUES (?, ?)
       ON CONFLICT (key) DO UPDATE SET value = excluded.value`,
    )
    .run(key, value);
}

export function recapGap(): RecapGap {
  const stored = meta(GAP_KEY);
  // An unreadable value falls back to the default rather than switching it off.
  return stored !== null && (RECAP_GAPS as readonly number[]).includes(Number(stored))
    ? (Number(stored) as RecapGap)
    : DEFAULT_RECAP_GAP;
}

export function setRecapGap(days: RecapGap): void {
  setMeta(GAP_KEY, String(days));
}

export function recapSettings(): { gapDays: RecapGap; lastVisit: string | null } {
  return { gapDays: recapGap(), lastVisit: meta(VISIT_KEY) };
}

/**
 * A finish counts if it falls after the visit. A date typed by hand is a
 * calendar day with no time, so it counts from the visit's own local day:
 * a game finished the evening of the last recap belongs in this one, and the
 * rare one that was already in that recap is a smaller wrong than dropping it.
 */
function finishedSince(finishedAt: string, since: string): boolean {
  if (/^\d{4}-\d{2}-\d{2}$/.test(finishedAt)) {
    const d = new Date(since);
    const pad = (n: number) => String(n).padStart(2, "0");
    return finishedAt >= `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  }
  return Date.parse(finishedAt) > Date.parse(since);
}

/** What happened between `since` and `now`; null when there's nothing to say. */
export function buildRecap(since: string, now: Date): Recap | null {
  const db = getDb();

  // Hours count when a sync saw them, as History counts them, and are
  // grouped the same way: by game row, then the store or IGDB id an unlinked
  // entry was recorded with, so two restored DOOMs stay two lines.
  // `activity` has its own `key` column, so the group gets another name.
  const played = (
    db
      .prepare(
        `SELECT ${GAME_KEY_SQL} AS game_key, MIN(game_id) AS game_id, title, platform,
         SUM(minutes) AS minutes,
         -- MIN skips nulls, so one entry with no known start (recorded before
         -- session 16) would leave a range that excludes its hours.
         CASE WHEN COUNT(since_at) = COUNT(*) THEN MIN(since_at) END AS "from",
         MAX(observed_at) AS "to"
       FROM activity
       WHERE kind = 'playtime' AND minutes > 0 AND observed_at > ?
       GROUP BY game_key
       ORDER BY minutes DESC, title`,
      )
      .all(since) as (Omit<Recap["played"][number], "key"> & { game_key: string })[]
  ).map(({ game_key, ...p }) => ({ key: game_key, ...p }));

  // MINE_SQL, as Stats and History count finishes, so the three never disagree.
  const finished = (
    db
      .prepare(
        `SELECT id, title, platform, finished_at FROM games
         WHERE status = 'finished' AND finished_at IS NOT NULL AND ${MINE_SQL}
         ORDER BY finished_at DESC, id`,
      )
      .all() as Recap["finished"]
  ).filter((f) => finishedSince(f.finished_at, since));

  const nowMs = now.getTime();
  const stalledGame = listGames({ status: "playing", availability: "owned" })
    .filter((g) => continueActivity(g, nowMs).activity === "stalled")
    .sort((a, b) => Date.parse(b.last_played_at!) - Date.parse(a.last_played_at!))[0];
  const stalled = stalledGame
    ? {
        id: stalledGame.id,
        title: stalledGame.title,
        last_played_at: stalledGame.last_played_at!,
        days: Math.floor((nowMs - Date.parse(stalledGame.last_played_at!)) / DAY),
      }
    : null;

  // The same pick the Recommend page opens on, so "More picks" lands on it
  // as the first card: Play next, your library only, and the page's default
  // time budget (Finish within 20 hours, web/src/pages/Recommend.tsx).
  const everything = listGames({ includeHidden: true });
  const top = recommend(listGames({ availability: "mine" }), "play-next", {
    budgetHours: RECOMMEND_PAGE_BUDGET,
    timeMode: "finish-within",
    taste: computeTasteProfile(everything),
    familiarity: computeFamiliarity(everything),
    now,
  })[0];
  const pick = top ? { id: top.game.id, title: top.game.title, reason: top.reason } : null;

  if (!played.length && !finished.length && !stalled && !pick) return null;
  const froms = played.map((p) => p.from).filter((f): f is string => !!f);
  return {
    since,
    shownAt: now.toISOString(),
    earliest: froms.length ? froms.reduce((a, b) => (b < a ? b : a)) : null,
    minutes: played.reduce((sum, p) => sum + p.minutes, 0),
    gamesPlayed: played.length,
    played: played.slice(0, RECAP_ROWS),
    finished: finished.slice(0, RECAP_ROWS),
    stalled,
    pick,
  };
}

/**
 * The app was opened: the recap, if one is due, recorded as shown.
 *
 * - **First run:** no visit yet, so there's nothing to recap from. This
 *   records one and shows nothing; the first recap comes a gap later.
 * - **Within the gap, or turned off:** nothing, and the visit stays put.
 * - **After the gap:** the recap, and the visit moves to now. If there's
 *   nothing at all to say (an empty library) it stays put instead, so the
 *   first recap with something in it still covers the whole stretch.
 */
export function openRecap(now = new Date()): Recap | null {
  const db = getDb();
  return db
    .transaction(() => {
      const gap = recapGap();
      if (gap === 0) return null;
      const last = meta(VISIT_KEY);
      if (!last) {
        setMeta(VISIT_KEY, now.toISOString());
        return null;
      }
      if (now.getTime() - Date.parse(last) < gap * DAY) return null;
      const recap = buildRecap(last, now);
      if (recap) setMeta(VISIT_KEY, now.toISOString());
      return recap;
    })
    .immediate();
}

/**
 * Dismissed. Recorded against the recap it closes, and only if that's still
 * the latest one: a card left open in an old tab mustn't speak for a newer
 * recap shown on another device.
 *
 * It doesn't move the visit. The visit is where the next recap starts, and
 * this recap's contents end when it was shown; moving the start to the
 * dismissal would drop whatever was played while the card sat open. Showing
 * already records the visit, which is what keeps a reload from bringing the
 * recap back.
 *
 * Returns false for a recap that's no longer the latest.
 */
export function dismissRecap(shownAt: string, now = new Date()): boolean {
  return getDb()
    .transaction(() => {
      if (meta(VISIT_KEY) !== shownAt) return false;
      setMeta(DISMISSED_KEY, JSON.stringify({ shownAt, at: now.toISOString() }));
      return true;
    })
    .immediate();
}

/** Demo mode backdates the visit so a fresh demo opens on a recap. */
export function setRecapVisit(at: string): void {
  setMeta(VISIT_KEY, at);
}
