import { getDb, type Platform } from "../db.js";
import { MINE_SQL } from "./library.js";
import { EFFECTIVE_SQL } from "./overrides.js";

/**
 * History and the year in review (docs/plans/2026-12-work-plan.md, session 16):
 * the first readers of the activity lib/activity.ts records.
 *
 * Two sources, on purpose:
 *
 * - **What was played, started and abandoned** comes from activity entries.
 *   They copy the title and outlive the game row, so a borrowed disc that went
 *   back still shows the evenings you spent on it.
 * - **Finishes** come from `games.finished_at`, filtered by `MINE_SQL`, which
 *   is exactly how Stats counts them. The two pages must never disagree on
 *   how many games you finished, and a finish date typed in by hand for a game
 *   finished years ago is a finish all the same, recorded or not.
 *
 * Hours are only as precise as the syncs that saw them: a sync after a week
 * away puts the week on that day. Each period is labelled by the sync before
 * (`since_at`) and the one that saw the hours, rather than pretending to know
 * which evening they were played.
 */

/** Weeks per page of History; a couple of months, which loads in one read. */
export const HISTORY_WEEKS_PER_PAGE = 8;

interface ActivityRow {
  game_key: string;
  game_id: number | null;
  title: string;
  normalized_title: string;
  platform: Platform;
  kind: "playtime" | "status" | "progress";
  source: "sync" | "manual";
  observed_at: string;
  since_at: string | null;
  minutes: number | null;
  from_value: string | null;
  to_value: string | null;
}

interface FinishRow {
  id: number;
  title: string;
  platform: Platform;
  finished_at: string;
}

export interface HistoryPlay {
  /** Tells games apart, an unlinked entry's included (GAME_KEY_SQL). */
  key: string;
  game_id: number | null;
  title: string;
  platform: Platform;
  minutes: number;
  /** The sync before the first one that saw these hours; null if not known. */
  from: string | null;
  /** The last sync that saw hours on this game this week. */
  to: string;
}

export interface HistoryMark {
  game_id: number | null;
  title: string;
  platform: Platform;
  at: string;
  /** `sync` for a status the sync inferred from playtime; `manual` for yours. */
  source: "sync" | "manual";
}

export interface HistoryWeek {
  /** Monday, as YYYY-MM-DD in the server's local time (the owner's machine). */
  start: string;
  minutes: number;
  played: HistoryPlay[];
  started: HistoryMark[];
  finished: HistoryMark[];
  abandoned: HistoryMark[];
}

/** A finish date the owner typed is a calendar day, not midnight UTC. */
function toDate(at: string): Date {
  const day = /^(\d{4})-(\d{2})-(\d{2})$/.exec(at);
  return day ? new Date(Number(day[1]), Number(day[2]) - 1, Number(day[3])) : new Date(at);
}

const pad = (n: number) => String(n).padStart(2, "0");

/** The Monday starting the local week `at` falls in, as YYYY-MM-DD. */
export function weekStart(at: string): string {
  const d = toDate(at);
  d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/**
 * When history begins: the recorded start, or the earliest entry if one is
 * older. A backup from before version 10 carries entries but not its start,
 * and restoring it into a newer library would otherwise call those years
 * unrecorded while their entries sit right there.
 */
function recordingSince(): string | null {
  const db = getDb();
  const row = db.prepare("SELECT value FROM sync_meta WHERE key = 'activity_since'").get() as
    { value: string } | undefined;
  const first = db.prepare("SELECT MIN(observed_at) AS at FROM activity").get() as {
    at: string | null;
  };
  const dates = [row?.value, first.at].filter((d): d is string => !!d);
  if (!dates.length) return null;
  return dates.reduce((a, b) => (Date.parse(b) < Date.parse(a) ? b : a));
}

/**
 * Which game an entry is about. Its row when it has one; otherwise the store
 * or IGDB id it was recorded with, since two games can share a title (DOOM
 * 1993 and 2016) and a restore leaves an entry unlinked exactly when it can't
 * tell them apart. Title and console only when there's no id at all.
 */
export const GAME_KEY_SQL = `COALESCE('game:' || game_id, 'steam:' || steam_appid,
  'epic:' || epic_app_name, 'igdb:' || igdb_id, platform || ':' || title)`;

const emptyWeek = (start: string): HistoryWeek => ({
  start,
  minutes: 0,
  played: [],
  started: [],
  finished: [],
  abandoned: [],
});

/** Every week with something in it, newest first. */
function allWeeks(): HistoryWeek[] {
  const db = getDb();
  const weeks = new Map<string, HistoryWeek>();
  const week = (at: string) => {
    const start = weekStart(at);
    let w = weeks.get(start);
    if (!w) weeks.set(start, (w = emptyWeek(start)));
    return w;
  };

  const rows = db
    .prepare(
      `SELECT ${GAME_KEY_SQL} AS game_key, game_id, title, normalized_title, platform, kind,
         source, observed_at, since_at, minutes, from_value, to_value
       FROM activity WHERE kind IN ('playtime', 'status') ORDER BY observed_at, id`,
    )
    .all() as ActivityRow[];
  for (const r of rows) {
    const w = week(r.observed_at);
    const mark = {
      game_id: r.game_id,
      title: r.title,
      platform: r.platform,
      at: r.observed_at,
      source: r.source,
    };
    if (r.kind === "playtime" && r.minutes) {
      w.minutes += r.minutes;
      // One line per game per week, by the same key the year uses.
      const same = w.played.find((p) => p.key === r.game_key);
      if (same) {
        same.minutes += r.minutes;
        same.to = r.observed_at;
      } else {
        w.played.push({
          key: r.game_key,
          game_id: r.game_id,
          title: r.title,
          platform: r.platform,
          minutes: r.minutes,
          from: r.since_at,
          to: r.observed_at,
        });
      }
    } else if (r.kind === "status" && r.from_value === "unplayed" && r.to_value === "playing") {
      w.started.push(mark);
    } else if (r.kind === "status" && r.to_value === "abandoned") {
      w.abandoned.push(mark);
    }
  }

  const finishes = db
    .prepare(
      `SELECT id, title, platform, finished_at FROM games
       WHERE status = 'finished' AND finished_at IS NOT NULL AND ${MINE_SQL}
       ORDER BY finished_at, id`,
    )
    .all() as FinishRow[];
  for (const f of finishes) {
    week(f.finished_at).finished.push({
      game_id: f.id,
      title: f.title,
      platform: f.platform,
      at: f.finished_at,
      source: "manual",
    });
  }

  for (const w of weeks.values()) w.played.sort((a, b) => b.minutes - a.minutes);
  // A week holding only entries History doesn't show (a status changed back
  // and forth, a finish whose date was moved to another week) isn't listed.
  return [...weeks.values()]
    .filter((w) => w.played.length + w.started.length + w.finished.length + w.abandoned.length)
    .sort((a, b) => b.start.localeCompare(a.start));
}

export function historyPage(offset = 0): {
  since: string | null;
  weeks: HistoryWeek[];
  more: boolean;
} {
  const weeks = allWeeks();
  return {
    since: recordingSince(),
    weeks: weeks.slice(offset, offset + HISTORY_WEEKS_PER_PAGE),
    more: weeks.length > offset + HISTORY_WEEKS_PER_PAGE,
  };
}

const hours = (minutes: number) => Math.round(minutes / 6) / 10;

export interface YearInReview {
  year: number;
  /** Years worth offering, newest first: any with activity or a finish, and this one. */
  years: number[];
  /** When recording began, so the page can say how much of the year it covers. */
  since: string | null;
  /** The whole year came before recording started. */
  beforeRecording: boolean;
  /** Recording started partway through this year. */
  partial: boolean;
  /** No activity and no finishes: nothing to review. */
  empty: boolean;
  hours: number;
  gamesPlayed: number;
  mostPlayed: { title: string; platform: Platform; hours: number }[];
  genres: { genre: string; hours: number }[];
  finished: number;
  /** The year's finish with the longest main story. */
  longestFinished: { id: number; title: string; hours: number } | null;
  started: number;
  abandoned: number;
}

/**
 * This year, as entries and finishes are filed: by the UTC year in their
 * stored timestamp. The route caps requests at it and the year list always
 * offers it, so the two can't disagree on New Year's Eve.
 */
export const currentYear = () => new Date().getUTCFullYear();

/**
 * The year as the snapshots saw it. Years are read off the stored ISO text,
 * `substr(…, 1, 4)`, as Stats reads finish years, so a finish on New Year's Eve
 * falls in the same year on both pages.
 */
export function yearInReview(year: number): YearInReview {
  const db = getDb();
  const y = String(year);
  const since = recordingSince();

  const yearsRows = db
    .prepare(
      `SELECT substr(observed_at, 1, 4) AS year FROM activity
       UNION SELECT substr(finished_at, 1, 4) FROM games
         WHERE status = 'finished' AND finished_at IS NOT NULL AND ${MINE_SQL}`,
    )
    .all() as { year: string }[];
  const years = [...new Set([currentYear(), ...yearsRows.map((r) => Number(r.year))])].sort(
    (a, b) => b - a,
  );

  const played = db
    .prepare(
      `SELECT MIN(game_id) AS game_id, title, platform, SUM(minutes) AS minutes FROM activity
       WHERE kind = 'playtime' AND substr(observed_at, 1, 4) = ?
       GROUP BY ${GAME_KEY_SQL}
       ORDER BY minutes DESC, title`,
    )
    .all(y) as { game_id: number | null; title: string; platform: Platform; minutes: number }[];
  const minutes = played.reduce((sum, p) => sum + p.minutes, 0);

  // Joined through the game for its genres, your corrections included. A
  // game whose row is gone has none to give, so its hours count in the total
  // but not here; like Stats, a game counts under each of its genres.
  const genres = db
    .prepare(
      `SELECT json_each.value AS genre, SUM(a.minutes) AS minutes
       FROM activity a JOIN games ON games.id = a.game_id, json_each(${EFFECTIVE_SQL.genres})
       WHERE a.kind = 'playtime' AND substr(a.observed_at, 1, 4) = ?
       GROUP BY genre ORDER BY minutes DESC, genre LIMIT 8`,
    )
    .all(y) as { genre: string; minutes: number }[];

  const finishedWhere = `status = 'finished' AND finished_at IS NOT NULL
    AND substr(finished_at, 1, 4) = ? AND ${MINE_SQL}`;
  const finished = (
    db.prepare(`SELECT COUNT(*) AS n FROM games WHERE ${finishedWhere}`).get(y) as { n: number }
  ).n;
  const longest = db
    .prepare(
      `SELECT id, title, ${EFFECTIVE_SQL.hltb_main} AS hours FROM games
       WHERE ${finishedWhere} AND ${EFFECTIVE_SQL.hltb_main} IS NOT NULL
       ORDER BY hours DESC, title LIMIT 1`,
    )
    .get(y) as { id: number; title: string; hours: number } | undefined;

  const statusCount = (where: string) =>
    (
      db
        .prepare(
          `SELECT COUNT(*) AS n FROM activity
           WHERE kind = 'status' AND substr(observed_at, 1, 4) = ? AND ${where}`,
        )
        .get(y) as { n: number }
    ).n;
  const started = statusCount("from_value = 'unplayed' AND to_value = 'playing'");
  const abandoned = statusCount("to_value = 'abandoned'");

  const anyActivity = (
    db.prepare("SELECT COUNT(*) AS n FROM activity WHERE substr(observed_at, 1, 4) = ?").get(y) as {
      n: number;
    }
  ).n;
  const sinceYear = since ? Number(since.slice(0, 4)) : null;

  return {
    year,
    years,
    since,
    beforeRecording: sinceYear == null || year < sinceYear,
    partial: sinceYear === year && since!.slice(5, 10) !== "01-01",
    empty: anyActivity === 0 && finished === 0,
    hours: hours(minutes),
    gamesPlayed: played.length,
    mostPlayed: played
      .slice(0, 5)
      .map((p) => ({ title: p.title, platform: p.platform, hours: hours(p.minutes) })),
    genres: genres.map((g) => ({ genre: g.genre, hours: hours(g.minutes) })),
    finished,
    longestFinished: longest
      ? { id: longest.id, title: longest.title, hours: Math.round(longest.hours * 10) / 10 }
      : null,
    started,
    abandoned,
  };
}
