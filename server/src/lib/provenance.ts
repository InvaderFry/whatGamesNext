import { getDb, type GameRow } from "../db.js";
import type { SourceMatch } from "./match.js";
import { playModes } from "./playModes.js";

/**
 * Where each enriched fact on a game came from, and when that source last
 * answered (session 12). Enrichment merges and keeps data (lib/enrich.ts), so
 * a label has to describe the value actually stored, not the last request:
 *
 *   - A single value (a rating, the release date, the cover) has one source:
 *     whichever wrote it. A source that answered with nothing, or failed,
 *     leaves the old row and its old date alone, so a value kept from three
 *     months ago says so.
 *   - A merged list (genres, tags, the play modes read from them) names every
 *     source with an entry in it. A run that keeps the stored list keeps its
 *     sources too, and if that list was stored before tracking began it gains
 *     an 'unknown' row rather than a guess.
 *   - A value with no row at all was stored before tracking began: "source
 *     unknown", worked out when read, never back-filled.
 */

export type Source = "igdb" | "steam" | "rawg" | "hltb" | "demo" | "unknown";

/**
 * Finer than the brief's field groups where one group holds values from
 * different sources: Metacritic's score can come from Steam or RAWG while the
 * IGDB ratings beside it come from IGDB, so each rating is its own field. The
 * detail view groups them back together.
 */
export const FIELDS = [
  "igdb_rating",
  "metacritic",
  "steam_reviews",
  "rawg_rating",
  "hltb",
  "release_date",
  "cover",
  "genres",
  "tags",
  "play_modes",
] as const;
export type Field = (typeof FIELDS)[number];

export interface Stamp {
  source: Source;
  /** Null only for 'unknown': nobody answered, the value was already there. */
  at: string | null;
  match?: SourceMatch | null;
}

export interface SourceEntry {
  source: Source;
  /** Null only for 'unknown'. */
  answered_at: string | null;
  matched_by: SourceMatch["by"] | null;
  matched_name: string | null;
  match_similarity: number | null;
}

export interface FieldSources {
  has_value: boolean;
  /** Newest first; empty when the field has no value. */
  sources: SourceEntry[];
}

const list = (json: string): string[] => {
  try {
    const v = JSON.parse(json) as unknown;
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
};

type ValueRow = Pick<
  GameRow,
  | "igdb_critic_rating"
  | "igdb_user_rating"
  | "metacritic"
  | "steam_review_pct"
  | "rawg_rating"
  | "hltb_main"
  | "hltb_extra"
  | "hltb_completionist"
  | "release_date"
  | "cover_url"
  | "genres"
  | "tags"
>;

/** Whether the game holds a value for `field` at all. */
export function hasValue(g: ValueRow, field: Field): boolean {
  switch (field) {
    case "igdb_rating":
      return g.igdb_critic_rating != null || g.igdb_user_rating != null;
    case "metacritic":
      return g.metacritic != null;
    case "steam_reviews":
      return g.steam_review_pct != null;
    case "rawg_rating":
      return g.rawg_rating != null;
    case "hltb":
      return g.hltb_main != null || g.hltb_extra != null || g.hltb_completionist != null;
    case "release_date":
      return g.release_date != null;
    case "cover":
      return g.cover_url != null;
    case "genres":
      return list(g.genres).length > 0;
    case "tags":
      return list(g.tags).length > 0;
    case "play_modes":
      return playModes([...list(g.tags), ...list(g.genres)]).length > 0;
  }
}

function upsert(gameId: number, field: Field, stamp: Stamp): void {
  getDb()
    .prepare(
      `INSERT INTO metadata_sources
         (game_id, field, source, answered_at, matched_by, matched_name, match_similarity)
       VALUES (@gameId, @field, @source, @at, @by, @name, @similarity)
       ON CONFLICT(game_id, field, source) DO UPDATE SET
         answered_at = excluded.answered_at, matched_by = excluded.matched_by,
         matched_name = excluded.matched_name, match_similarity = excluded.match_similarity`,
    )
    .run({
      gameId,
      field,
      source: stamp.source,
      at: stamp.at,
      by: stamp.match?.by ?? null,
      name: stamp.match?.name ?? null,
      similarity: stamp.match?.similarity ?? null,
    });
}

function clear(gameId: number, field: Field): void {
  getDb()
    .prepare("DELETE FROM metadata_sources WHERE game_id = ? AND field = ?")
    .run(gameId, field);
}

/**
 * A single value was just written by `stamp.source`. It replaces whatever was
 * there, so any other source's claim on the field goes with it.
 */
export function recordValue(gameId: number, field: Field, stamp: Stamp): void {
  clear(gameId, field);
  upsert(gameId, field, stamp);
}

/**
 * A list field was just written. `final` is what was stored; `fresh` holds
 * what each source that answered this time offered. `replaced` says the
 * stored list was thrown away and rebuilt from `fresh` alone; otherwise the
 * old entries were kept alongside, and so are their sources.
 */
export function recordList(
  gameId: number,
  field: Field,
  final: string[],
  fresh: [Stamp, string[]][],
  opts: { replaced: boolean; hadValue: boolean },
): void {
  const db = getDb();
  if (!final.length || opts.replaced) {
    clear(gameId, field);
  } else if (opts.hadValue) {
    const tracked = db
      .prepare("SELECT 1 FROM metadata_sources WHERE game_id = ? AND field = ? LIMIT 1")
      .get(gameId, field);
    // Kept entries from before tracking: say so rather than credit whoever
    // answered today with them.
    if (!tracked) upsert(gameId, field, { source: "unknown", at: null });
  }
  if (!final.length) return;
  // A source is named only if something it offered made it into the stored
  // list: the tag cap can cut a source's last few entries off entirely.
  const stored = new Set(final.map((v) => v.toLowerCase()));
  for (const [stamp, values] of fresh) {
    if (values.some((v) => stored.has(v.toLowerCase()))) upsert(gameId, field, stamp);
  }
}

/** Every field with a value on a freshly seeded row, credited to one source (the demo). */
export function recordAll(gameId: number, g: ValueRow, stamp: Stamp): void {
  for (const field of FIELDS) if (hasValue(g, field)) recordValue(gameId, field, stamp);
}

/** For a game that's been deleted: its sources mean nothing without it. */
export function forgetSources(gameId: number): void {
  getDb().prepare("DELETE FROM metadata_sources WHERE game_id = ?").run(gameId);
}

/**
 * What the detail view shows: per field, whether there's a value and who it's
 * from. A value with no recorded source predates tracking and reads 'unknown'.
 * A recorded source for a field that's since lost its value isn't shown.
 */
export function sourcesFor(game: GameRow): Record<Field, FieldSources> {
  const rows = getDb()
    .prepare(
      `SELECT field, source, answered_at, matched_by, matched_name, match_similarity
       FROM metadata_sources WHERE game_id = ?
       ORDER BY answered_at IS NULL, answered_at DESC, source`,
    )
    .all(game.id) as (SourceEntry & { field: Field })[];
  const out = {} as Record<Field, FieldSources>;
  for (const field of FIELDS) {
    const has = hasValue(game, field);
    let sources = has ? rows.filter((r) => r.field === field).map(({ field: _f, ...r }) => r) : [];
    if (has && !sources.length) {
      sources = [
        {
          source: "unknown",
          answered_at: null,
          matched_by: null,
          matched_name: null,
          match_similarity: null,
        },
      ];
    }
    out[field] = { has_value: has, sources };
  }
  return out;
}
