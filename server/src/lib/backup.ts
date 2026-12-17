import { createHash, randomBytes } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {
  getDb,
  OWNERSHIPS,
  PLATFORMS,
  type GameRow,
  type Ownership,
  type Platform,
  type ShelfSource,
  type Store,
} from "../db.js";
import { env } from "../env.js";
import { activitySummary, listActivity, setActivitySince, type ActivityEntry } from "./activity.js";
import { LIBRARY_KIND } from "./libraryExport.js";
import { findExistingGame } from "./library.js";
import { normalizeTitle } from "./match.js";
import { compactQueue } from "./queue.js";
import {
  OVERRIDE_FIELDS,
  OverrideError,
  overrideColumn,
  parseOverride,
  rederiveDifficulty,
} from "./overrides.js";
import {
  parsePresetConfig,
  parsePresetName,
  userPresets,
  writePreset,
  unshadowedName,
  type PresetConfig,
} from "./presets.js";
import { splitCsvLine, splitCsvRecords, toCsvLine } from "./import.js";

/**
 * Backup and restore of the part of the library you wrote yourself.
 *
 * Everything else in `games` — ratings, lengths, review scores, cover art,
 * playtime — comes back by re-syncing and re-enriching. These columns don't:
 * they exist only in data/games.db, and deleting that file is the documented
 * way to start over. So this is the one thing in the app worth a backup.
 */

/**
 * 2 added `never_recommend` and `taste_feedback`; 3 added `presets`, your saved
 * Recommend configurations. Version 4 adds manual progress. Version 5 adds the
 * borrowed shelf: each game's `platform`, whether it's borrowed, and the games
 * you took off the shelf (`shelfRemoved`, JSON only, like presets). Version 6 adds
 * `was_borrowed`, which keeps a disc you once borrowed safe from an IGDB refresh.
 * Version 7 adds `shelf_kept`: an unrated disc you picked by hand to keep on
 * the shelf. Version 8 adds `activity`, the history lib/activity.ts records,
 * which no sync can rebuild. Version 9 adds your corrections to fetched facts
 * (lib/overrides.ts): lengths, release date, genres, tags and play modes. The
 * lists are stored as the database holds them, a JSON array in text, in both
 * formats, so a file compares field for field with the row. Version 10 adds
 * `since_at` to playtime entries: when the sync before last saw the game, which
 * History labels the hours by, and `activitySince`, when recording started, so
 * a restored history isn't read as unrecorded. Presets, the
 * removed list and activity are JSON only:
 * a CSV is one row per game, and has
 * nowhere to put them. Older files still restore (anything missing means
 * "leave alone"); this build refuses anything newer, so an older build refuses
 * a newer file by saying "update the app" rather than "a backup doesn't have a
 * column called…".
 */
export const BACKUP_VERSION = 10;

/**
 * The largest restore request, in MB. It was 10 while a backup held only what
 * you wrote, which a big library with long notes comes nowhere near. Activity
 * history (version 8) grows for as long as the app is used: an entry is about
 * 350 bytes in the file, and a heavy year of daily syncs is a few thousand
 * entries, so 50 leaves decades of history restorable. A test round-trips a
 * file past the old limit to keep export and restore in step.
 */
export const RESTORE_LIMIT_MB = 50;

/**
 * What a file says it is. A backup and a library export both carry titles,
 * statuses and notes, so without this a friend's export restores as if it were
 * yours: their statuses and notes over the top of your own.
 *
 * A recovery file is the safety copy a restore writes before it changes
 * anything (see `writeRecoveryFile`). It isn't a backup: it records, for each
 * field the restore changed, the value before and the value written, so that
 * undoing it reverts that restore and nothing else.
 */
export const BACKUP_KIND = "whatgamesnext-backup";
export const RECOVERY_KIND = "whatgamesnext-recovery";
type BackupKind = typeof BACKUP_KIND | typeof RECOVERY_KIND;

export interface BackupGame {
  // Identity, so a restore can find the game again after a fresh sync.
  title: string;
  normalized_title: string;
  store: Store;
  steam_appid: number | null;
  epic_app_name: string | null;
  /**
   * Part of the identity: the Wii disc on the shelf and the Steam game you own
   * can share a title, and a restore must put each one's notes back on the
   * right row. Missing (any backup before version 5) means `pc`.
   */
  platform: Platform;
  // The authored part. All nullable, including the two columns the database
  // stores NOT NULL: an export always fills them in, but a CSV someone trimmed
  // by hand may not have the column at all, and a missing column has to mean
  // "leave it alone" rather than "set it to the default".
  status: GameRow["status"] | null;
  status_changed_at: string | null;
  finished_at: string | null;
  personal_rating: number | null;
  progress_pct: number | null;
  notes: string | null;
  queue_position: number | null;
  hidden: 0 | 1 | null;
  difficulty_override: number | null;
  /**
   * Recommendation feedback (lib/feedback.ts), as the database stores it.
   * `snoozed_until` is left out on purpose: a snooze lasts a night to a few
   * months, and one restored long after it was set would either have lapsed
   * already or hide a game nobody remembers snoozing.
   */
  never_recommend: 0 | 1 | null;
  taste_feedback: -1 | 1 | null;
  /** Borrowed or back on the shelf. Only a shelf game is ever anything but owned. */
  ownership: Ownership | null;
  borrowed_at: string | null;
  /** Borrowed at some point, even if it's back on the shelf now. Never cleared by a restore. */
  was_borrowed: 0 | 1 | null;
  /** Picked by hand to stay on the shelf (Fill from IGDB's unrated list). */
  shelf_kept: 0 | 1 | null;
  /** Your corrections (version 9). The lists are JSON text, as the database stores them. */
  hltb_main_override: number | null;
  hltb_extra_override: number | null;
  hltb_completionist_override: number | null;
  release_date_override: string | null;
  genres_override: string | null;
  tags_override: string | null;
  play_modes_override: string | null;
  /**
   * Recovery files only: each field one restore changed, as it was before
   * (`from`) and as the restore left it (`to`). The authored fields above are
   * all null in a recovery file; this is what undo applies.
   */
  revert?: Partial<Record<AuthoredField, { from: unknown; to: unknown }>>;
}

/**
 * One preset: in a backup, what to set it to; in a recovery file, `from` and
 * `to` as for a game's fields, where null means "didn't exist".
 */
export interface BackupPreset {
  name: string;
  config?: PresetConfig;
  from?: PresetConfig | null;
  to?: PresetConfig | null;
}

/** One game taken off the borrowed shelf (lib/shelf.ts), so it stays off after a restore. */
export interface RemovedEntry {
  title: string;
  normalized_title: string;
  platform: Platform;
  igdb_id: number | null;
  shelf_source: ShelfSource;
  removed_at: string;
}

export interface Backup {
  kind: BackupKind;
  version: number;
  exportedAt: string;
  games: BackupGame[];
  /** Your own presets; built-ins ship with the app. Absent in CSV and before version 3. */
  presets?: BackupPreset[];
  /**
   * In a backup, games taken off the shelf. In a recovery file, the ones that
   * restore added, which undo takes out again. Absent in CSV and before version 5.
   */
  shelfRemoved?: RemovedEntry[];
  /**
   * In a backup, every activity entry. In a recovery file, the ones that
   * restore added, which undo takes out again. Absent in CSV and before version 8.
   */
  activity?: ActivityEntry[];
  /**
   * In a backup, when activity recording started, so a restored history isn't
   * read as unrecorded (version 10). In a recovery file, the start a restore
   * replaced (`from`) and what it set (`to`), for undo.
   */
  activitySince?: string | { from: string | null; to: string } | null;
}

export interface RestoreSummary {
  restored: number;
  unchanged: number;
  /** Titles in the backup with nothing in the library to attach them to. */
  notFound: string[];
  /**
   * File name, under data/backups, of what the changed games looked like just
   * before. Null when nothing changed, so there was nothing to save.
   */
  recoveryFile: string | null;
  /** Undo only: games with fields changed since the restore, which it left alone. */
  conflicts: Conflict[];
  /** Presets added or changed. */
  presetsRestored: number;
  /** Undo only: presets changed since the restore, which it left alone. */
  presetConflicts: string[];
  /** Games added to (or, on undo, taken out of) the removed-from-shelf list. */
  shelfRemoved: number;
  /** Activity entries added (or, on undo, taken out). */
  activity: number;
  /** When history starts, if the restore (or undo) moved it. */
  activitySince: { from: string | null; to: string } | null;
}

export interface Conflict {
  title: string;
  fields: AuthoredField[];
}

const COLUMNS: Exclude<keyof BackupGame, "revert">[] = [
  "title",
  "normalized_title",
  "store",
  "steam_appid",
  "epic_app_name",
  "platform",
  "status",
  "status_changed_at",
  "finished_at",
  "personal_rating",
  "notes",
  "progress_pct",
  "queue_position",
  "hidden",
  "difficulty_override",
  "never_recommend",
  "taste_feedback",
  "ownership",
  "borrowed_at",
  "was_borrowed",
  "shelf_kept",
  "hltb_main_override",
  "hltb_extra_override",
  "hltb_completionist_override",
  "release_date_override",
  "genres_override",
  "tags_override",
  "play_modes_override",
];

/** Fields a restore writes back. The rest are only there to find the row. */
const AUTHORED = [
  "status",
  "status_changed_at",
  "finished_at",
  "personal_rating",
  "notes",
  "progress_pct",
  "queue_position",
  "hidden",
  "difficulty_override",
  "never_recommend",
  "taste_feedback",
  "ownership",
  "borrowed_at",
  "was_borrowed",
  "shelf_kept",
  "hltb_main_override",
  "hltb_extra_override",
  "hltb_completionist_override",
  "release_date_override",
  "genres_override",
  "tags_override",
  "play_modes_override",
] as const satisfies readonly (keyof BackupGame)[];

const STATUSES: GameRow["status"][] = ["unplayed", "playing", "finished", "abandoned"];

/**
 * Only games carrying something you did. A library is mostly rows the app
 * filled in by itself, and a backup of those is a slower way to re-sync.
 *
 * `status` alone isn't evidence: it's inferred from playtime for anything with
 * two hours on it, and `status_changed_at` is written only by the PATCH route,
 * so a value there is what marks a status as yours.
 */
export const AUTHORED_FILTER = `
  status_changed_at IS NOT NULL
  OR finished_at IS NOT NULL
  OR personal_rating IS NOT NULL
  OR progress_pct IS NOT NULL
  OR notes IS NOT NULL
  OR queue_position IS NOT NULL
  OR difficulty_override IS NOT NULL
  OR hidden = 1
  OR never_recommend = 1
  OR taste_feedback IS NOT NULL
  OR borrowed_at IS NOT NULL
  OR was_borrowed = 1
  OR shelf_kept = 1
  OR hltb_main_override IS NOT NULL
  OR hltb_extra_override IS NOT NULL
  OR hltb_completionist_override IS NOT NULL
  OR release_date_override IS NOT NULL
  OR genres_override IS NOT NULL
  OR tags_override IS NOT NULL
  OR play_modes_override IS NOT NULL
`;

export function exportBackup(): Backup {
  const games = getDb()
    .prepare(`SELECT ${COLUMNS.join(", ")} FROM games WHERE ${AUTHORED_FILTER} ORDER BY id`)
    .all() as BackupGame[];
  return {
    kind: BACKUP_KIND,
    version: BACKUP_VERSION,
    exportedAt: new Date().toISOString(),
    games,
    presets: userPresets().map(({ name, config }) => ({ name, config })),
    shelfRemoved: getDb()
      .prepare(
        `SELECT title, normalized_title, platform, igdb_id, shelf_source, removed_at
         FROM shelf_removed ORDER BY id`,
      )
      .all() as RemovedEntry[],
    activity: listActivity(),
    activitySince: activitySummary().since,
  };
}

export function toCsv(backup: Backup): string {
  const rows = backup.games.map((g) => toCsvLine(COLUMNS.map((c) => g[c])));
  return [COLUMNS.join(","), ...rows].join("\n") + "\n";
}

function fail(message: string): never {
  throw new Error(message);
}

function asNumber(value: unknown, field: string, title: string): number | null {
  if (value == null || value === "") return null;
  const n = Number(value);
  if (!Number.isInteger(n))
    fail(`${title}: ${field} must be a whole number, got "${String(value)}"`);
  return n;
}

function asText(value: unknown): string | null {
  if (value == null) return null;
  const s = String(value).trim();
  return s ? s : null;
}

/** Normalize one entry from either format, rejecting anything the schema would. */
function toBackupGame(raw: Record<string, unknown>): BackupGame {
  const title = asText(raw.title) ?? fail("every entry needs a title");
  const rating = asNumber(raw.personal_rating, "personal_rating", title);
  if (rating != null && (rating < 1 || rating > 10)) {
    fail(`${title}: personal_rating must be between 1 and 10, got ${rating}`);
  }
  const difficulty = asNumber(raw.difficulty_override, "difficulty_override", title);
  if (difficulty != null && (difficulty < 1 || difficulty > 5)) {
    fail(`${title}: difficulty_override must be between 1 and 5, got ${difficulty}`);
  }
  const progress_pct = asNumber(raw.progress_pct, "progress_pct", title);
  if (progress_pct !== null && (progress_pct < 0 || progress_pct > 100))
    fail(`${title}: progress_pct must be 0–100`);
  const feedback = asNumber(raw.taste_feedback, "taste_feedback", title);
  if (feedback != null && feedback !== 1 && feedback !== -1) {
    fail(`${title}: taste_feedback must be 1 or -1 (more or less like this), got ${feedback}`);
  }
  const status = asText(raw.status) as GameRow["status"] | null;
  if (status && !STATUSES.includes(status)) fail(`${title}: unknown status "${status}"`);
  const platform = (asText(raw.platform) ?? "pc") as Platform;
  if (!PLATFORMS.includes(platform)) fail(`${title}: unknown platform "${platform}"`);
  const ownership = asText(raw.ownership) as Ownership | null;
  if (ownership && !OWNERSHIPS.includes(ownership)) {
    fail(`${title}: unknown ownership "${ownership}"`);
  }
  // The shelf's rule, so a hand-edited file can't break it: PC games are
  // owned, and a console game is on the shelf, borrowed or not.
  if (ownership && (platform === "pc") !== (ownership === "owned")) {
    fail(
      platform === "pc"
        ? `${title}: a PC game can't be ${ownership} — only games on the borrowed shelf can`
        : `${title}: a ${platform} game is on the borrowed shelf, so it's borrowable or borrowed`,
    );
  }

  return {
    title,
    // A backup written by hand may not carry it; the export always does.
    normalized_title: asText(raw.normalized_title) ?? "",
    store: (asText(raw.store) as Store | null) ?? "other",
    steam_appid: asNumber(raw.steam_appid, "steam_appid", title),
    epic_app_name: asText(raw.epic_app_name),
    platform,
    status,
    status_changed_at: asText(raw.status_changed_at),
    finished_at: asText(raw.finished_at),
    personal_rating: rating,
    notes: asText(raw.notes),
    progress_pct,
    queue_position: asNumber(raw.queue_position, "queue_position", title),
    hidden:
      raw.hidden == null || raw.hidden === ""
        ? null
        : asNumber(raw.hidden, "hidden", title)
          ? 1
          : 0,
    difficulty_override: difficulty,
    never_recommend:
      raw.never_recommend == null || raw.never_recommend === ""
        ? null
        : asNumber(raw.never_recommend, "never_recommend", title)
          ? 1
          : 0,
    taste_feedback: feedback as -1 | 1 | null,
    ownership,
    borrowed_at: asText(raw.borrowed_at),
    was_borrowed:
      raw.was_borrowed == null || raw.was_borrowed === ""
        ? null
        : asNumber(raw.was_borrowed, "was_borrowed", title)
          ? 1
          : 0,
    shelf_kept:
      raw.shelf_kept == null || raw.shelf_kept === ""
        ? null
        : asNumber(raw.shelf_kept, "shelf_kept", title)
          ? 1
          : 0,
    ...toCorrections(raw, title),
  };
}

/**
 * The corrections in one entry, checked by the same rules as the detail
 * view's, so a hand-edited file can't store what the app would refuse. A CSV
 * cell is text, so a length arrives as "12.5" and a list as its JSON; a JSON
 * file written by hand may hold the list itself. Either way it's stored as the
 * database writes it, which is what lets a restore see it's already there.
 */
function toCorrections(
  raw: Record<string, unknown>,
  title: string,
): Pick<BackupGame, ReturnType<typeof overrideColumn>> {
  const out: Record<string, string | number | null> = {};
  for (const field of OVERRIDE_FIELDS) {
    const column = overrideColumn(field);
    let value = raw[column];
    if (value === "") value = null;
    try {
      if (value != null && field.startsWith("hltb_") && typeof value === "string") {
        value = Number(value);
      } else if (value != null && ["genres", "tags", "play_modes"].includes(field)) {
        if (typeof value === "string") value = JSON.parse(value) as unknown;
      }
      out[column] = value == null ? null : parseOverride(field, value);
    } catch (err) {
      if (err instanceof OverrideError || err instanceof SyntaxError) {
        fail(
          `${title}: ${column} ${err instanceof SyntaxError ? "isn't a JSON list" : `— ${err.message}`}`,
        );
      }
      throw err;
    }
  }
  // parseOverride returns a number for a length and text for the rest.
  return out as Pick<BackupGame, ReturnType<typeof overrideColumn>>;
}

/** The removed-from-shelf list in a JSON file, checked like everything else in it. */
function toRemovedEntries(raw: unknown): RemovedEntry[] | undefined {
  if (raw === undefined) return undefined;
  if (!Array.isArray(raw)) fail("`shelfRemoved` must be a list");
  return raw.map((entry: unknown) => {
    const e = (entry && typeof entry === "object" ? entry : {}) as Record<string, unknown>;
    const title = asText(e.title) ?? fail("every removed shelf game needs a title");
    const platform = asText(e.platform) as Platform | null;
    if (!platform || platform === "pc" || !PLATFORMS.includes(platform)) {
      fail(`${title}: a removed shelf game needs a console platform (wii or gamecube)`);
    }
    const source = (asText(e.shelf_source) ?? "pasted") as ShelfSource;
    if (source !== "pasted" && source !== "igdb") fail(`${title}: unknown shelf_source`);
    return {
      title,
      normalized_title: asText(e.normalized_title) || normalizeTitle(title),
      platform,
      igdb_id: asNumber(e.igdb_id, "igdb_id", title),
      shelf_source: source,
      removed_at: asText(e.removed_at) ?? "",
    };
  });
}

const ACTIVITY_KINDS = ["playtime", "status", "progress"];

/** An optional date in an activity entry: absent before version 10. */
function asDate(raw: unknown, title: string): string | null {
  const value = asText(raw);
  if (value != null && Number.isNaN(Date.parse(value))) fail(`${title}: unreadable activity date`);
  return value;
}
const ACTIVITY_SOURCES = ["sync", "manual"];

/** A recovery file's record of the recording start a restore moved. */
function toSinceChange(raw: unknown): { from: string | null; to: string } | null {
  if (raw == null) return null;
  const r = (typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const to = asDate(r.to, "activitySince");
  if (!to) fail("`activitySince` in a recovery file needs a `to`");
  return { from: asDate(r.from, "activitySince"), to };
}

/** The activity history in a JSON file, checked like everything else in it. */
function toActivityEntries(raw: unknown): ActivityEntry[] | undefined {
  if (raw === undefined) return undefined;
  if (!Array.isArray(raw)) fail("`activity` must be a list");
  return raw.map((entry: unknown) => {
    const e = (entry && typeof entry === "object" ? entry : {}) as Record<string, unknown>;
    const title = asText(e.title) ?? fail("every activity entry needs a title");
    const key = asText(e.key) ?? fail(`${title}: an activity entry needs a key`);
    const platform = asText(e.platform) as Platform | null;
    if (!platform || !PLATFORMS.includes(platform)) fail(`${title}: unknown activity platform`);
    const kind = asText(e.kind) ?? "";
    if (!ACTIVITY_KINDS.includes(kind)) fail(`${title}: unknown activity kind "${kind}"`);
    const source = asText(e.source) ?? "";
    if (!ACTIVITY_SOURCES.includes(source)) fail(`${title}: unknown activity source "${source}"`);
    const observed = asText(e.observed_at);
    if (!observed || Number.isNaN(Date.parse(observed))) fail(`${title}: activity needs a date`);
    return {
      key,
      title,
      normalized_title: asText(e.normalized_title) || normalizeTitle(title),
      platform,
      steam_appid: asNumber(e.steam_appid, "steam_appid", title),
      epic_app_name: asText(e.epic_app_name),
      igdb_id: asNumber(e.igdb_id, "igdb_id", title),
      kind: kind as ActivityEntry["kind"],
      source: source as ActivityEntry["source"],
      observed_at: observed,
      minutes: asNumber(e.minutes, "minutes", title),
      since_at: asDate(e.since_at, title),
      from_value: asText(e.from_value),
      to_value: asText(e.to_value),
      finished_at: asText(e.finished_at),
    };
  });
}

const KNOWN_COLUMNS = new Set<string>(COLUMNS);

/**
 * Columns only a library export has. Finding one is how a file with no `kind`
 * (any CSV, or a JSON export from before kinds existed) is recognised as the
 * wrong sort of file rather than reported as merely having odd columns.
 */
const LIBRARY_EXPORT_COLUMNS = [
  "hours_played",
  "length_hours",
  "my_score",
  "shortlist_position",
  "steam_review_pct",
  "release_year",
];

const NOT_A_BACKUP_LIBRARY =
  "this is a library export (the one for sharing or AI chats), not a backup, so it can't be restored — use a file from Backup → Download instead";

/**
 * Refuse a file carrying columns a backup doesn't have. They used to be
 * ignored, which is exactly how a library export got through: its title,
 * status and notes columns look like a backup's, and the rest was dropped.
 */
function checkColumns(columns: string[]) {
  if (columns.some((c) => LIBRARY_EXPORT_COLUMNS.includes(c))) fail(NOT_A_BACKUP_LIBRARY);
  const unknown = columns.filter((c) => !KNOWN_COLUMNS.has(c));
  if (unknown.length) {
    fail(
      `a backup doesn't have ${unknown.length === 1 ? "a column" : "columns"} called ${unknown
        .map((c) => `\`${c}\``)
        .join(", ")} — remove ${unknown.length === 1 ? "it" : "them"} and try again`,
    );
  }
}

const IDENTITY = ["title", "normalized_title", "store", "steam_appid", "epic_app_name", "platform"];

/**
 * One game from a recovery file. The values are checked the same way a
 * backup's are, so a hand-edited file can't put a rating of 50 in the
 * database, but applied as written: they came from the database to begin with.
 */
function toRecoveryGame(raw: Record<string, unknown>): BackupGame {
  const revert = raw.revert as Record<string, { from?: unknown; to?: unknown }> | undefined;
  const title = asText(raw.title) ?? "a game";
  if (!revert || typeof revert !== "object") fail(`${title}: a recovery entry needs \`revert\``);
  const extra = Object.keys(raw).filter((k) => k !== "revert" && !IDENTITY.includes(k));
  if (extra.length) fail(`${title}: a recovery entry doesn't have ${extra.join(", ")}`);
  const fields = Object.keys(revert);
  const unknown = fields.filter((f) => !(AUTHORED as readonly string[]).includes(f));
  if (unknown.length) fail(`${title}: can't revert ${unknown.join(", ")}`);

  const identity = Object.fromEntries(IDENTITY.map((k) => [k, raw[k]]));
  const pick = (side: "from" | "to") =>
    Object.fromEntries(fields.map((f) => [f, revert[f]?.[side] ?? null]));
  const game = toBackupGame({ ...identity, ...pick("from") });
  toBackupGame({ ...identity, ...pick("to") });
  const out: BackupGame["revert"] = {};
  for (const f of fields as AuthoredField[]) {
    out[f] = { from: revert[f].from ?? null, to: revert[f].to ?? null };
  }
  for (const f of AUTHORED) (game as unknown as Record<string, unknown>)[f] = null;
  return { ...game, revert: out };
}

// SQLite NOCASE folds ASCII only. Unicode lowercasing can merge distinct saved names.
const presetKey = (name: string) => name.replace(/[A-Z]/g, (c) => c.toLowerCase());

/**
 * Every preset in a file, checked the way saving one from the page is. A name
 * a built-in has since taken is renamed the way the library renames it, so a
 * backup made before that release still restores.
 */
function toBackupPresets(raw: unknown, kind: BackupKind): BackupPreset[] | undefined {
  if (raw === undefined) return undefined;
  if (!Array.isArray(raw)) fail("`presets` must be a list");
  const entries = raw.map(
    (entry: unknown) =>
      (entry && typeof entry === "object" ? entry : {}) as Record<string, unknown>,
  );
  const names = entries.map((e) => parsePresetName(e.name));
  const inFile = new Set(names.map(presetKey));
  const seen = new Set<string>();
  return entries.map((e, i) => {
    const name = unshadowedName(names[i], (n) => inFile.has(presetKey(n)));
    try {
      const key = presetKey(name);
      if (seen.has(key)) fail("duplicate preset name");
      seen.add(key);
      if (kind === RECOVERY_KIND) {
        const side = (v: unknown) => (v == null ? null : parsePresetConfig(v));
        return { name, from: side(e.from), to: side(e.to) };
      }
      return { name, config: parsePresetConfig(e.config) };
    } catch (err) {
      fail(`preset "${name}": ${(err as Error).message}`);
    }
  });
}

/** Accepts either format: JSON round-trips exactly, CSV opens in a spreadsheet. */
export function parseBackup(text: string): Backup {
  const trimmed = text.trim();
  if (!trimmed) fail("that file is empty");

  if (trimmed.startsWith("{")) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      fail("that doesn't look like a backup file — the JSON wouldn't parse");
    }
    const body = parsed as Omit<Partial<Backup>, "kind"> & { kind?: unknown; options?: unknown };
    if (body.kind === LIBRARY_KIND || (body.kind == null && body.options != null)) {
      fail(NOT_A_BACKUP_LIBRARY);
    }
    if (body.kind != null && body.kind !== BACKUP_KIND && body.kind !== RECOVERY_KIND) {
      fail(`this file says it's a "${String(body.kind)}", not a whatGamesNext backup`);
    }
    // Backups written before `kind` existed all carry a version, so a JSON file
    // with neither is something else that happens to have a games list.
    if (body.kind == null && typeof body.version !== "number") {
      fail("that doesn't look like a whatGamesNext backup — it has no `kind` or `version`");
    }
    if (!Array.isArray(body.games)) fail("a backup needs a `games` array");
    // Refusing beats guessing. A newer file may carry columns this build would
    // drop on the floor, and a restore that silently loses half your notes is
    // worse than one that declines and tells you why.
    if (typeof body.version === "number" && body.version > BACKUP_VERSION) {
      fail(
        `this backup is version ${body.version}, but this version of whatGamesNext only understands version ${BACKUP_VERSION} — update the app first`,
      );
    }
    const games = body.games as unknown[];
    if (body.kind === RECOVERY_KIND) {
      return {
        kind: RECOVERY_KIND,
        version: typeof body.version === "number" ? body.version : BACKUP_VERSION,
        exportedAt: typeof body.exportedAt === "string" ? body.exportedAt : "",
        games: games.map((g) => toRecoveryGame(g as Record<string, unknown>)),
        presets: toBackupPresets(body.presets, RECOVERY_KIND),
        shelfRemoved: toRemovedEntries(body.shelfRemoved),
        activity: toActivityEntries(body.activity),
        activitySince: toSinceChange(body.activitySince),
      };
    }
    checkColumns([
      ...new Set(games.flatMap((g) => (g && typeof g === "object" ? Object.keys(g) : []))),
    ]);
    return {
      kind: BACKUP_KIND,
      version: typeof body.version === "number" ? body.version : BACKUP_VERSION,
      exportedAt: typeof body.exportedAt === "string" ? body.exportedAt : "",
      games: games.map((g) => toBackupGame(g as Record<string, unknown>)),
      presets: toBackupPresets(body.presets, BACKUP_KIND),
      shelfRemoved: toRemovedEntries(body.shelfRemoved),
      activity: toActivityEntries(body.activity),
      activitySince:
        body.activitySince == null ? null : asDate(body.activitySince, "activitySince"),
    };
  }

  // The Markdown export, for an AI chat. Not a table this could read anyway,
  // but worth naming, since "needs a title column" wouldn't say why.
  if (trimmed.startsWith("# My game library")) fail(NOT_A_BACKUP_LIBRARY);

  const records = splitCsvRecords(trimmed);
  const header = splitCsvLine(records[0]).map((c) => c.trim().toLowerCase());
  if (!header.includes("title")) fail("a CSV backup needs a header row with a `title` column");
  checkColumns(header);
  const games = records.slice(1).map((record) => {
    const cells = splitCsvLine(record);
    const raw: Record<string, unknown> = {};
    header.forEach((name, i) => (raw[name] = cells[i]));
    return toBackupGame(raw);
  });
  return { kind: BACKUP_KIND, version: BACKUP_VERSION, exportedAt: "", games };
}

type AuthoredField = (typeof AUTHORED)[number];

export interface FieldChange {
  field: AuthoredField;
  from: unknown;
  to: unknown;
}

export interface PlannedGame {
  id: number;
  title: string;
  changes: FieldChange[];
}

/** A preset a restore adds (`from` null), replaces, or on undo removes (`to` null). */
export interface PlannedPreset {
  name: string;
  from: PresetConfig | null;
  to: PresetConfig | null;
}

/** What a restore would do, worked out without writing anything. */
export interface RestorePlan {
  games: PlannedGame[];
  unchanged: number;
  notFound: string[];
  /** Undo only: fields changed since the restore, which it will leave alone. */
  conflicts: Conflict[];
  presets: PlannedPreset[];
  /** Undo only: presets changed since the restore, which it will leave alone. */
  presetConflicts: string[];
  /**
   * Removed-from-shelf entries to add (a backup) or take out (an undo). A
   * restore never deletes a shelf game: it only stops one coming back.
   */
  shelfRemoved: { add: RemovedEntry[]; drop: RemovedEntry[] };
  /** Activity entries to add (a backup) or take out (an undo), matched on their key. */
  activity: { add: ActivityEntry[]; drop: ActivityEntry[] };
  /** The recording start to set, and what it was; null to leave it. */
  activitySince: { from: string | null; to: string } | null;
}

/** Configs come out of `parsePresetConfig` with their keys in one order, so this is equality. */
const sameConfig = (a: PresetConfig | null, b: PresetConfig | null) =>
  JSON.stringify(a) === JSON.stringify(b);

/**
 * Presets follow the same rules as games. A backup wins for every preset it
 * names and never deletes one it doesn't. An undo puts a preset back only
 * while it's still what the restore wrote.
 */
function planPresets(entries: BackupPreset[] | undefined) {
  const presets: PlannedPreset[] = [];
  const presetConflicts: string[] = [];
  const current = new Map(userPresets().map((p) => [presetKey(p.name), p]));
  for (const entry of entries ?? []) {
    const existing = current.get(presetKey(entry.name));
    const now = existing?.config ?? null;
    // An existing preset keeps its own spelling of the name.
    const name = existing?.name ?? entry.name;
    let target: PresetConfig | null;
    if (entry.config) target = entry.config;
    else if (sameConfig(now, entry.to ?? null)) target = entry.from ?? null;
    else {
      if (!sameConfig(now, entry.from ?? null)) presetConflicts.push(name);
      continue;
    }
    if (sameConfig(now, target)) continue;
    presets.push({ name, from: now, to: target });
  }
  return { presets, presetConflicts };
}

const removedKey = (e: Pick<RemovedEntry, "platform" | "normalized_title">) =>
  `${e.platform}:${e.normalized_title}`;

/**
 * A backup adds the entries the library doesn't have and never takes one out,
 * like presets. An undo takes out what its restore added.
 */
function planShelfRemoved(backup: Backup): RestorePlan["shelfRemoved"] {
  const current = new Set(
    (
      getDb().prepare("SELECT platform, normalized_title FROM shelf_removed").all() as Pick<
        RemovedEntry,
        "platform" | "normalized_title"
      >[]
    ).map(removedKey),
  );
  const entries = backup.shelfRemoved ?? [];
  if (backup.kind === RECOVERY_KIND) {
    return { add: [], drop: entries.filter((e) => current.has(removedKey(e))) };
  }
  const add: RemovedEntry[] = [];
  for (const e of entries) {
    if (current.has(removedKey(e))) continue;
    current.add(removedKey(e));
    add.push(e);
  }
  return { add, drop: [] };
}

/**
 * Which game a restored activity entry belongs to, or null to keep it
 * unlinked. A store or IGDB id decides when the entry has one; the title only
 * when it has no store id and exactly one game on that console spells it that
 * way.
 * Two games can share a title (DOOM 1993 and DOOM 2016 on Steam), and history
 * attached to the wrong one is worse than history attached to none: the entry
 * keeps its title and console either way.
 */
function activityLinker(): (e: ActivityEntry) => number | null {
  const db = getDb();
  const byId = {
    steam: db.prepare("SELECT id FROM games WHERE steam_appid = ? AND platform = ?"),
    epic: db.prepare("SELECT id FROM games WHERE epic_app_name = ? AND platform = ?"),
    igdb: db.prepare("SELECT id FROM games WHERE igdb_id = ? AND platform = ?"),
  };
  const byTitle = db.prepare("SELECT id FROM games WHERE normalized_title = ? AND platform = ?");
  const only = (rows: unknown[]) => (rows.length === 1 ? (rows[0] as { id: number }).id : null);
  return (e) => {
    if (e.steam_appid != null) return only(byId.steam.all(e.steam_appid, e.platform));
    if (e.epic_app_name) return only(byId.epic.all(e.epic_app_name, e.platform));
    // An IGDB id comes from enrichment, which a fresh library may not have run
    // yet, so not finding one falls back to the title; finding two doesn't.
    if (e.igdb_id != null) {
      const rows = byId.igdb.all(e.igdb_id, e.platform);
      if (rows.length) return only(rows);
    }
    return only(byTitle.all(e.normalized_title, e.platform));
  };
}

/**
 * Activity follows the removed list: a backup adds the entries the library
 * doesn't have, by key, so restoring the same file twice adds nothing the
 * second time; an undo takes out what its restore added.
 */
function planActivity(backup: Backup): RestorePlan["activity"] {
  const current = new Set(
    (getDb().prepare("SELECT key FROM activity").all() as { key: string }[]).map((r) => r.key),
  );
  const entries = backup.activity ?? [];
  if (backup.kind === RECOVERY_KIND) {
    return { add: [], drop: entries.filter((e) => current.has(e.key)) };
  }
  const add: ActivityEntry[] = [];
  for (const e of entries) {
    if (current.has(e.key)) continue;
    current.add(e.key);
    add.push(e);
  }
  return { add, drop: [] };
}

/**
 * When recording started, after the restore. A restored history from before
 * this library began recording was recorded all the same, so the start moves
 * back to the earlier of the file's own start and its earliest entry (a file
 * from before version 10 has no start). It never moves forward. An undo puts
 * back the start its restore replaced, unless something has moved it since.
 */
function planActivitySince(backup: Backup, added: ActivityEntry[]): RestorePlan["activitySince"] {
  const current = activitySummary().since;
  if (backup.kind === RECOVERY_KIND) {
    const change = backup.activitySince;
    if (!change || typeof change !== "object" || current !== change.to) return null;
    return change.from ? { from: current, to: change.from } : null;
  }
  const candidates = [
    typeof backup.activitySince === "string" ? backup.activitySince : null,
    ...added.map((e) => e.observed_at),
  ].filter((d): d is string => !!d);
  if (!candidates.length) return null;
  const earliest = candidates.reduce((a, b) => (Date.parse(b) < Date.parse(a) ? b : a));
  if (current && Date.parse(current) <= Date.parse(earliest)) return null;
  return { from: current, to: earliest };
}

/**
 * Work out every change a backup would make.
 *
 * The rule for a backup is one sentence: it wins for every field it carries a
 * value for, and a null in it never clears something the row already has. That
 * makes restoring onto a fresh sync exact, and a hand-trimmed CSV safe to
 * paste.
 *
 * A recovery file (undo) works field by field instead: a field goes back to
 * what it was only while it still holds what the restore wrote. One you've
 * changed since is yours, so it's left alone and reported as a conflict.
 *
 * Games it can't match are reported, not created. A backup carries no ratings,
 * lengths or cover art, so a row invented here would be a bare title pretending
 * to be a game you own.
 */
export function planRestore(backup: Backup): RestorePlan {
  const db = getDb();
  const notFound: string[] = [];
  const conflicts = new Map<number, Conflict>();
  // Keyed by row, so a file naming the same game twice is planned the way it
  // will be applied: in order, the later entry building on the earlier one.
  const before = new Map<number, { title: string; values: Record<string, unknown> }>();
  const after = new Map<number, Record<string, unknown>>();
  /** Rows the file named, as opposed to ones pulled in by the shortlist below. */
  const matched = new Set<number>();
  const load = (id: number) => {
    if (before.has(id)) return;
    const row = db
      .prepare(`SELECT title, ${AUTHORED.join(", ")} FROM games WHERE id = ?`)
      .get(id) as Record<string, unknown> & { title: string };
    const values: Record<string, unknown> = {};
    for (const f of AUTHORED) values[f] = row[f];
    before.set(id, { title: row.title, values });
    after.set(id, { ...values });
  };

  for (const entry of backup.games) {
    const match = findExistingGame({
      // The same normalizer the library was built with. Lowercasing alone
      // isn't it: `normalized_title` has had punctuation folded, roman
      // numerals mapped and edition suffixes stripped, so a hand-written
      // "Control: Ultimate Edition" would never match the "Control" row it
      // obviously means.
      normalizedTitle: entry.normalized_title || normalizeTitle(entry.title),
      steamAppid: entry.steam_appid,
      epicAppName: entry.epic_app_name,
      platform: entry.platform,
    });
    if (!match) {
      notFound.push(entry.title);
      continue;
    }
    load(match.id);
    matched.add(match.id);
    const current = after.get(match.id)!;
    const target: Record<string, unknown> = { ...current };
    if (entry.revert) {
      for (const [field, { from, to }] of Object.entries(entry.revert) as [
        AuthoredField,
        { from: unknown; to: unknown },
      ][]) {
        if (current[field] === to) target[field] = from;
        else if (current[field] !== from) {
          const conflict = conflicts.get(match.id) ?? {
            title: before.get(match.id)!.title,
            fields: [],
          };
          conflict.fields.push(field);
          conflicts.set(match.id, conflict);
        }
      }
    } else {
      for (const field of AUTHORED) target[field] = entry[field] ?? current[field];
      // Once borrowed stays borrowed: an older file's 0 doesn't undo a borrow
      // made since, and a file that says borrowed is a borrow. Only undo,
      // above, can take the flag back off, because it's reversing a restore.
      if (current.was_borrowed === 1 || target.ownership === "borrowed") target.was_borrowed = 1;
    }
    // The two travel together. A file that says "on the shelf" carries no
    // date, and a null never clears, so without this a game restored to the
    // shelf would keep the date it was borrowed and read as borrowed.
    if (target.ownership !== "borrowed") target.borrowed_at = null;
    after.set(match.id, target);
  }

  // The shortlist is renumbered after a restore (`compactQueue`), and that
  // moves games the file never named: put Hades at 1 and whatever was at 1
  // drops to 2. Worked out here, the same way, so the preview shows those
  // moves and the recovery file holds those games, or undo can't put the
  // order back.
  const queued = db.prepare("SELECT id FROM games WHERE queue_position IS NOT NULL").all() as {
    id: number;
  }[];
  for (const { id } of queued) load(id);
  [...after.entries()]
    .filter(([, v]) => v.queue_position != null)
    .sort(([a, x], [b, y]) => (x.queue_position as number) - (y.queue_position as number) || a - b)
    .forEach(([, v], i) => (v.queue_position = i + 1));

  const plan: RestorePlan = {
    games: [],
    unchanged: 0,
    notFound,
    conflicts: [...conflicts.values()],
    ...planPresets(backup.presets),
    shelfRemoved: planShelfRemoved(backup),
    activity: planActivity(backup),
    activitySince: null,
  };
  plan.activitySince = planActivitySince(backup, plan.activity.add);
  for (const [id, { title, values }] of before) {
    const target = after.get(id)!;
    const changes = AUTHORED.filter((f) => target[f] !== values[f]).map((field) => ({
      field,
      from: values[field],
      to: target[field],
    }));
    if (changes.length) plan.games.push({ id, title, changes });
    else if (matched.has(id) && !conflicts.has(id)) plan.unchanged++;
  }
  return plan;
}

/**
 * A short digest of a plan. The preview hands it out and the apply sends it
 * back: if the library changed in between (a sync, an edit in another tab),
 * the plan no longer matches what was shown, and the restore is refused
 * rather than applying changes nobody saw.
 */
export function planFingerprint(plan: RestorePlan): string {
  return createHash("sha256").update(JSON.stringify(plan)).digest("hex").slice(0, 16);
}

/** Thrown when an apply's fingerprint no longer matches; carries the new plan to show instead. */
export class StalePreviewError extends Error {
  constructor(readonly plan: RestorePlan) {
    super(
      "your library changed since that preview, so the restore wasn't applied — check the updated list and apply again",
    );
  }
}

/** Recovery files kept before the oldest is deleted. Each holds only the games one restore touched. */
export const RECOVERY_FILES_KEPT = 20;
/** A timestamp, then a random suffix: two restores in the same millisecond must not share a file. */
const RECOVERY_NAME = /^before-restore-[\dTZ-]+-[0-9a-f]{8}\.json$/;

export function recoveryDir(): string {
  return path.join(env.dataDir, "backups");
}

/**
 * Save how to undo a restore, before it touches the database: if this can't
 * be saved, the restore doesn't happen.
 *
 * It holds each changed field's value before and after, not a snapshot of the
 * games. A snapshot would put back every field on undo, including a note you
 * wrote after the restore, on a game the restore only moved down the
 * shortlist.
 */
function writeRecoveryFile(plan: RestorePlan, now: string): string {
  const db = getDb();
  const identity = db.prepare(`SELECT ${IDENTITY.join(", ")} FROM games WHERE id = ?`);
  const games = plan.games.map((g) => ({
    ...(identity.get(g.id) as Record<string, unknown>),
    revert: Object.fromEntries(g.changes.map((c) => [c.field, { from: c.from, to: c.to }])),
  }));
  const file = {
    kind: RECOVERY_KIND,
    version: BACKUP_VERSION,
    exportedAt: now,
    games,
    presets: plan.presets.map((p) => ({ name: p.name, from: p.from, to: p.to })),
    shelfRemoved: plan.shelfRemoved.add,
    activity: plan.activity.add,
    activitySince: plan.activitySince,
  };

  const dir = recoveryDir();
  fs.mkdirSync(dir, { recursive: true });
  // Colons and dots out, so the name is valid on every filesystem. The suffix
  // makes a clash vanishingly unlikely, and "wx" makes one an error to retry
  // rather than a silent overwrite of another restore's undo.
  const stamp = now.replace(/[:.]/g, "-");
  let name = "";
  for (let attempt = 0; ; attempt++) {
    name = `before-restore-${stamp}-${randomBytes(4).toString("hex")}.json`;
    try {
      fs.writeFileSync(path.join(dir, name), JSON.stringify(file, null, 2), { flag: "wx" });
      break;
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== "EEXIST" || attempt >= 4) throw err;
    }
  }

  // Timestamps sort as text, so the oldest are first.
  const old = fs
    .readdirSync(dir)
    .filter((f) => RECOVERY_NAME.test(f))
    .sort();
  for (const f of old.slice(0, Math.max(0, old.length - RECOVERY_FILES_KEPT))) {
    fs.rmSync(path.join(dir, f), { force: true });
  }
  return name;
}

/** Read back a recovery file by the name a restore returned, and nothing else. */
export function readRecoveryFile(name: string): Backup {
  // The name arrives from a request, so it must not be a path.
  if (!RECOVERY_NAME.test(name)) fail("that isn't the name of a recovery file");
  let text: string;
  try {
    text = fs.readFileSync(path.join(recoveryDir(), name), "utf8");
  } catch {
    fail(`recovery file ${name} is gone — it may have been cleaned up`);
  }
  const backup = parseBackup(text);
  if (backup.kind !== RECOVERY_KIND) fail(`${name} isn't a recovery file`);
  return backup;
}

/** Apply a backup to the library, saving a recovery file first. See `planRestore` for the rules. */
export function importBackup(
  backup: Backup,
  options: { expectedFingerprint?: string } = {},
): RestoreSummary {
  const db = getDb();
  const now = new Date().toISOString();
  // Synchronous from here to the end, so nothing can change the library
  // between planning the restore and applying it.
  const plan = planRestore(backup);
  if (options.expectedFingerprint && planFingerprint(plan) !== options.expectedFingerprint) {
    throw new StalePreviewError(plan);
  }
  const summary: RestoreSummary = {
    restored: plan.games.length,
    unchanged: plan.unchanged,
    notFound: plan.notFound,
    conflicts: plan.conflicts,
    presetsRestored: plan.presets.length,
    presetConflicts: plan.presetConflicts,
    shelfRemoved: plan.shelfRemoved.add.length + plan.shelfRemoved.drop.length,
    activity: plan.activity.add.length + plan.activity.drop.length,
    activitySince: plan.activitySince,
    recoveryFile:
      plan.games.length ||
      plan.presets.length ||
      plan.shelfRemoved.add.length ||
      plan.activity.add.length ||
      plan.activitySince
        ? writeRecoveryFile(plan, now)
        : null,
  };

  // All or nothing: a half-applied restore is harder to reason about than one
  // that refused, and the parse above has already rejected bad values.
  db.transaction(() => {
    for (const game of plan.games) {
      const sets = game.changes.map((c) => `${c.field} = @${c.field}`).join(", ");
      const params: Record<string, unknown> = { id: game.id };
      for (const c of game.changes) params[c.field] = c.to;
      db.prepare(`UPDATE games SET ${sets} WHERE id = @id`).run(params);
      // Difficulty is worked out from the lists a correction replaces.
      if (game.changes.some((c) => c.field === "genres_override" || c.field === "tags_override")) {
        rederiveDifficulty(game.id);
      }
    }
    compactQueue(db);
    for (const p of plan.presets) writePreset(p.name, p.to);
    const add = db.prepare(
      `INSERT INTO shelf_removed (title, normalized_title, platform, igdb_id, shelf_source, removed_at)
       VALUES (@title, @normalized_title, @platform, @igdb_id, @shelf_source, @removed_at)`,
    );
    for (const e of plan.shelfRemoved.add) add.run(e);
    const drop = db.prepare(
      "DELETE FROM shelf_removed WHERE platform = @platform AND normalized_title = @normalized_title",
    );
    for (const e of plan.shelfRemoved.drop) drop.run(e);
    const addActivity = db.prepare(
      `INSERT OR IGNORE INTO activity (key, game_id, title, normalized_title, platform,
         steam_appid, epic_app_name, igdb_id, kind, source, observed_at, minutes, since_at,
         from_value, to_value, finished_at)
       VALUES (@key, @game_id, @title, @normalized_title, @platform, @steam_appid,
         @epic_app_name, @igdb_id, @kind, @source, @observed_at, @minutes, @since_at,
         @from_value, @to_value, @finished_at)`,
    );
    const link = activityLinker();
    for (const e of plan.activity.add) addActivity.run({ ...e, game_id: link(e) });
    const dropActivity = db.prepare("DELETE FROM activity WHERE key = ?");
    for (const e of plan.activity.drop) dropActivity.run(e.key);
    if (plan.activitySince) setActivitySince(plan.activitySince.to);
  })();

  return summary;
}
