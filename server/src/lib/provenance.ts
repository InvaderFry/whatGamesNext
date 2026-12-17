import { getDb, type GameRow } from "../db.js";
import type { SourceMatch } from "./match.js";
import { playModes } from "./playModes.js";

/**
 * Where each enriched fact on a game came from, and when that source last
 * answered (session 12). Enrichment merges and keeps data (lib/enrich.ts), so
 * a label has to describe the value actually stored, not the last request:
 *
 *   - A single value (a rating, one of the three lengths, the release date,
 *     the cover) has one source: whichever wrote it. A source that answered
 *     with nothing, or failed, leaves the old row and its old date alone, so a
 *     value kept from three months ago says so.
 *   - A merged list (genres, tags, the play modes read from them) names every
 *     source with an entry still in it. Each row keeps the entries it's
 *     credited with, so when the tag cap pushes a source's last entry out, its
 *     credit goes too. Entries kept from before tracking began are credited
 *     to 'unknown' rather than to a guess.
 *   - A value with no row at all was stored before tracking began: "source
 *     unknown", worked out when read, never back-filled.
 */

export type Source = "igdb" | "steam" | "rawg" | "hltb" | "demo" | "unknown";

/**
 * One field per value that's updated on its own, which is finer than the
 * brief's groups. Every column is COALESCEd separately (lib/enrich.ts), so an
 * answer with the main-story length but no completionist time keeps the old
 * completionist figure, and that figure must keep its old date. Likewise
 * IGDB's critic and player ratings, and Metacritic's score, which can come
 * from Steam or RAWG. The detail view groups them back together.
 */
export const FIELDS = [
  "igdb_critic",
  "igdb_user",
  "metacritic",
  "steam_reviews",
  "rawg_rating",
  "hltb_main",
  "hltb_extra",
  "hltb_completionist",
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
    case "igdb_critic":
      return g.igdb_critic_rating != null;
    case "igdb_user":
      return g.igdb_user_rating != null;
    case "metacritic":
      return g.metacritic != null;
    case "steam_reviews":
      return g.steam_review_pct != null;
    case "rawg_rating":
      return g.rawg_rating != null;
    case "hltb_main":
      return g.hltb_main != null;
    case "hltb_extra":
      return g.hltb_extra != null;
    case "hltb_completionist":
      return g.hltb_completionist != null;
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

/** `entries` is set for list fields only: the stored entries this row is credited with. */
function upsert(gameId: number, field: Field, stamp: Stamp, entries: string[] | null = null): void {
  getDb()
    .prepare(
      `INSERT INTO metadata_sources
         (game_id, field, source, answered_at, matched_by, matched_name, match_similarity, entries)
       VALUES (@gameId, @field, @source, @at, @by, @name, @similarity, @entries)
       ON CONFLICT(game_id, field, source) DO UPDATE SET
         answered_at = excluded.answered_at, matched_by = excluded.matched_by,
         matched_name = excluded.matched_name, match_similarity = excluded.match_similarity,
         entries = excluded.entries`,
    )
    .run({
      gameId,
      field,
      source: stamp.source,
      at: stamp.at,
      by: stamp.match?.by ?? null,
      name: stamp.match?.name ?? null,
      similarity: stamp.match?.similarity ?? null,
      entries: entries && JSON.stringify(entries),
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
 * A list field was just written. `final` is what was stored and `stored` what
 * was there before; `fresh` holds what each source that answered this time
 * offered. `replaced` says the old list was thrown away and rebuilt from
 * `fresh` alone; otherwise its entries were merged in after the fresh ones,
 * and the cap may have cut some of them.
 *
 * Every row ends up credited with exactly the stored entries it supplied, and
 * a row left with none is dropped. A source that answers again is credited
 * with its fresh entries and with its earlier ones that are still there, at
 * the new date: it just answered, and has no second row to keep the old date
 * on. (Only Steam can do that, during an IGDB outage, since RAWG is asked only
 * when IGDB had nothing.)
 */
export function recordList(
  gameId: number,
  field: Field,
  final: string[],
  fresh: [Stamp, string[]][],
  opts: { replaced: boolean; stored: string[] },
): void {
  const kept = new Map(final.map((v) => [v.toLowerCase(), v]));
  const surviving = (values: string[]) => {
    const out = new Map<string, string>();
    for (const v of values) {
      const k = v.toLowerCase();
      if (kept.has(k) && !out.has(k)) out.set(k, kept.get(k)!);
    }
    return [...out.values()];
  };

  const before = opts.replaced ? [] : rowsOf(gameId, field);
  clear(gameId, field);
  if (!final.length) return;

  if (!opts.replaced) {
    // Stored entries no row is credited with were there before tracking began.
    const credited = new Set(before.flatMap((r) => r.entries.map((e) => e.toLowerCase())));
    const unknown = surviving(opts.stored.filter((v) => !credited.has(v.toLowerCase())));
    if (unknown.length) upsert(gameId, field, { source: "unknown", at: null }, unknown);
  }
  // A source counts as answering this list only if something it sent is in
  // it. One that sent nothing for it (IGDB with a rating but no tags), or
  // whose entries were all cut, hasn't vouched for its old ones again.
  const answered = new Set<Source>();
  for (const [stamp, values] of fresh) {
    if (!surviving(values).length) continue;
    answered.add(stamp.source);
    const old = before.find((r) => r.stamp.source === stamp.source)?.entries ?? [];
    upsert(gameId, field, stamp, surviving([...values, ...old]));
  }
  // Rows that didn't answer this time keep their date and match, less anything cut.
  for (const r of before) {
    if (answered.has(r.stamp.source)) continue;
    const mine = surviving(r.entries);
    if (mine.length) upsert(gameId, field, r.stamp, mine);
  }
}

/** A list field's rows as stamps, with the entries each is credited with. */
function rowsOf(gameId: number, field: Field): { stamp: Stamp; entries: string[] }[] {
  const rows = getDb()
    .prepare(
      `SELECT source, answered_at, matched_by, matched_name, match_similarity, entries
       FROM metadata_sources WHERE game_id = ? AND field = ?`,
    )
    .all(gameId, field) as (SourceEntry & { entries: string | null })[];
  return rows.map((r) => ({
    stamp: {
      source: r.source,
      at: r.answered_at,
      match: r.matched_by
        ? { by: r.matched_by, name: r.matched_name, similarity: r.match_similarity }
        : null,
    },
    entries: r.entries ? list(r.entries) : [],
  }));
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
