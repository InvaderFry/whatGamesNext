import { randomUUID } from "node:crypto";
import { getDb, type GameRow, type Platform } from "../db.js";

/**
 * Activity history (docs/plans/2026-12-work-plan.md, session 11): what
 * changed between syncs, recorded as it's seen, because cumulative playtime
 * can't rebuild the past. Session 16's History and year in review read it
 * (lib/history.ts), and are only as trustworthy as the rules here.
 *
 * - **Playtime.** Steam reports a lifetime counter. The first time a game is
 *   seen after recording starts sets a baseline and records no hours: those
 *   hours were played some time before, and putting them on today would be
 *   invented history. After that, a higher counter records the difference,
 *   dated when the sync observed it, so a sync after a week away puts the week
 *   on that day. A lower counter (a refund, family sharing, a bad response)
 *   records nothing and becomes the new baseline.
 * - **Status and progress.** Each change records what it was and what it
 *   became: by hand (`manual`) or by a sync's promotion to Playing (`sync`).
 *   A change to Finished carries the finish date the game ended up with,
 *   which may be years before it was observed.
 * - **Borrowable shelf games aren't recorded.** They're your friend's discs;
 *   a borrowed one is at your place and is.
 *
 * Every write here runs inside the caller's transaction, beside the game
 * update that caused it, so an event can't exist without its change or the
 * other way round.
 */

export type ActivityKind = "playtime" | "status" | "progress";
export type ActivitySource = "sync" | "manual";

export interface ActivityEntry {
  /** Random and stable, so a restore can tell an entry it already has. */
  key: string;
  title: string;
  normalized_title: string;
  platform: Platform;
  /** The game's ids when recorded, so a restore can tell same-titled games apart. */
  steam_appid: number | null;
  epic_app_name: string | null;
  igdb_id: number | null;
  kind: ActivityKind;
  source: ActivitySource;
  observed_at: string;
  /** Playtime only: minutes played since the previous sync. */
  minutes: number | null;
  /**
   * Playtime only: when the sync before this one last saw the game, so the
   * minutes were played between then and `observed_at`. Null for entries
   * recorded before session 16 began keeping it.
   */
  since_at: string | null;
  /** Status or progress before and after, as text ("unplayed", "40"); null for none. */
  from_value: string | null;
  to_value: string | null;
  /** A change to Finished: the game's finish date as it was left. */
  finished_at: string | null;
}

export const ACTIVITY_COLUMNS = [
  "key",
  "title",
  "normalized_title",
  "platform",
  "steam_appid",
  "epic_app_name",
  "igdb_id",
  "kind",
  "source",
  "observed_at",
  "minutes",
  "since_at",
  "from_value",
  "to_value",
  "finished_at",
] as const;

type GameRef = Pick<
  GameRow,
  | "id"
  | "title"
  | "normalized_title"
  | "platform"
  | "ownership"
  | "steam_appid"
  | "epic_app_name"
  | "igdb_id"
>;

/** The parts of an entry copied from its game rather than describing the change. */
type Copied =
  "key" | "title" | "normalized_title" | "platform" | "steam_appid" | "epic_app_name" | "igdb_id";

const recorded = (game: GameRef) => game.ownership !== "borrowable";

function insert(game: GameRef, entry: Omit<ActivityEntry, Copied>) {
  getDb()
    .prepare(
      `INSERT INTO activity (key, game_id, title, normalized_title, platform, steam_appid,
         epic_app_name, igdb_id, kind, source, observed_at, minutes, since_at, from_value,
         to_value, finished_at)
       VALUES (@key, @game_id, @title, @normalized_title, @platform, @steam_appid,
         @epic_app_name, @igdb_id, @kind, @source, @observed_at, @minutes, @since_at,
         @from_value, @to_value, @finished_at)`,
    )
    .run({
      ...entry,
      key: randomUUID(),
      game_id: game.id,
      title: game.title,
      normalized_title: game.normalized_title,
      platform: game.platform,
      steam_appid: game.steam_appid ?? null,
      epic_app_name: game.epic_app_name ?? null,
      igdb_id: game.igdb_id ?? null,
    });
}

/** A game's row as the recorders need it. */
export function gameRef(id: number): GameRef {
  return getDb()
    .prepare(
      `SELECT id, title, normalized_title, platform, ownership, steam_appid, epic_app_name,
         igdb_id FROM games WHERE id = ?`,
    )
    .get(id) as GameRef;
}

/** A sync saw `counter` lifetime minutes on this game. */
export function recordPlaytime(game: GameRef, counter: number, now: string): void {
  if (!recorded(game)) return;
  const db = getDb();
  const baseline = db
    .prepare("SELECT playtime_minutes, observed_at FROM activity_baseline WHERE game_id = ?")
    .get(game.id) as { playtime_minutes: number; observed_at: string } | undefined;
  if (baseline && counter > baseline.playtime_minutes) {
    insert(game, {
      kind: "playtime",
      source: "sync",
      observed_at: now,
      minutes: counter - baseline.playtime_minutes,
      since_at: baseline.observed_at,
      from_value: null,
      to_value: null,
      finished_at: null,
    });
  }
  // Written on every sighting, an unchanged counter included: its time is
  // when the game was last seen, which bounds the next entry's minutes. A
  // week of daily syncs with nothing played makes Friday's hours "between
  // Thursday and Friday", not "since last Saturday".
  db.prepare(
    `INSERT INTO activity_baseline (game_id, playtime_minutes, observed_at) VALUES (?, ?, ?)
     ON CONFLICT (game_id) DO UPDATE SET playtime_minutes = excluded.playtime_minutes,
       observed_at = excluded.observed_at`,
  ).run(game.id, counter, now);
}

const asText = (value: string | number | null) => (value == null ? null : String(value));

/** A change of status or progress, recorded only if something actually changed. */
export function recordChange(
  game: GameRef,
  kind: "status" | "progress",
  from: string | number | null,
  to: string | number | null,
  source: ActivitySource,
  now: string,
  finishedAt: string | null = null,
): void {
  if (!recorded(game) || from === to) return;
  insert(game, {
    kind,
    source,
    observed_at: now,
    minutes: null,
    since_at: null,
    from_value: asText(from),
    to_value: asText(to),
    finished_at: kind === "status" && to === "finished" ? finishedAt : null,
  });
}

/** Every entry, oldest first, for a backup. */
export function listActivity(): ActivityEntry[] {
  return getDb()
    .prepare(`SELECT ${ACTIVITY_COLUMNS.join(", ")} FROM activity ORDER BY observed_at, id`)
    .all() as ActivityEntry[];
}

/** For Settings: since when, and how much. */
export function activitySummary(): { since: string | null; entries: number } {
  const db = getDb();
  const since = db.prepare("SELECT value FROM sync_meta WHERE key = 'activity_since'").get() as
    { value: string } | undefined;
  const { n } = db.prepare("SELECT COUNT(*) AS n FROM activity").get() as { n: number };
  return { since: since?.value ?? null, entries: n };
}

/** Move the recording start; only a restore does (lib/backup.ts). */
export function setActivitySince(at: string): void {
  getDb()
    .prepare(
      `INSERT INTO sync_meta (key, value) VALUES ('activity_since', ?)
       ON CONFLICT (key) DO UPDATE SET value = excluded.value`,
    )
    .run(at);
}
