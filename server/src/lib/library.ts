import { getDb, type GameRow, type Platform, type Store } from "../db.js";
import { gameRef, recordChange, recordPlaytime } from "./activity.js";
import { SET_ASIDE_SQL } from "./feedback.js";
import { normalizeTitle } from "./match.js";
import { steamCoverUrl, type SteamOwnedGame } from "../sources/steam.js";
import type { EpicGame } from "../sources/epic.js";
import type { ImportedGame } from "./import.js";
import { recordValue } from "./provenance.js";
import { effective, EFFECTIVE_SQL } from "./overrides.js";

/**
 * Upsert helpers. A game owned on more than one store collapses into a single
 * row with store='both', which is why titles are matched at all — no id is
 * shared across stores.
 */

export type MatchedBy = "steam_appid" | "epic_app_name" | "title";

export interface MatchedGame {
  id: number;
  title: string;
  store: Store;
  playtime_minutes: number;
  matchedBy: MatchedBy;
}

export interface MatchKeys {
  normalizedTitle: string;
  steamAppid?: number | null;
  epicAppName?: string | null;
  /**
   * Only rows on this platform match; `pc` when left out, which is every store
   * sync and pasted import. A title is shared between a game you own on Steam
   * and the Wii disc on the borrowed shelf, and folding one into the other would
   * either give your Steam playtime to a borrowed disc or put a shelf game in
   * your Steam library.
   */
  platform?: Platform;
}

/** A merge that happened on a title rather than an id, so it can be reported. */
export interface MergeNote {
  /** The incoming title, as the store spells it. */
  title: string;
  /** The title of the row it was folded into. */
  into: string;
  /** What that row was before the merge. */
  store: Store;
}

/**
 * Find the row an incoming game belongs to.
 *
 * A store id is authoritative and comes first: two Steam games that normalize
 * to the same title — DOOM (1993) and DOOM (2016) — are different appids and
 * must stay different rows. Falling back to the title is what merges a game
 * owned on two stores, so it is kept, but only against rows carrying no id of
 * the kind we're holding: an Epic row has no appid and is a genuine candidate,
 * another Steam row has one and is a different game.
 */
export function findExistingGame(keys: MatchKeys): MatchedGame | null {
  const db = getDb();
  const select = "SELECT id, title, store, playtime_minutes FROM games";
  type Row = Omit<MatchedGame, "matchedBy">;
  const platform = keys.platform ?? "pc";

  if (keys.steamAppid != null) {
    const row = db
      .prepare(`${select} WHERE steam_appid = ? AND platform = ?`)
      .get(keys.steamAppid, platform) as Row | undefined;
    if (row) return { ...row, matchedBy: "steam_appid" };
  }
  if (keys.epicAppName) {
    const row = db
      .prepare(`${select} WHERE epic_app_name = ? AND platform = ?`)
      .get(keys.epicAppName, platform) as Row | undefined;
    if (row) return { ...row, matchedBy: "epic_app_name" };
  }

  const guards = [
    keys.steamAppid != null ? "AND steam_appid IS NULL" : "",
    keys.epicAppName ? "AND epic_app_name IS NULL" : "",
  ].join(" ");
  // Oldest wins where several rows share a title: stable across syncs, and the
  // one most likely to be carrying the user's ratings and notes already.
  const row = db
    .prepare(`${select} WHERE normalized_title = ? AND platform = ? ${guards} ORDER BY id LIMIT 1`)
    .get(keys.normalizedTitle, platform) as Row | undefined;
  return row ? { ...row, matchedBy: "title" } : null;
}

/**
 * Two hours — Steam's own refund window, and a fair line between "launched it
 * once to see if it runs" and "actually started playing this".
 */
export const PLAYED_THRESHOLD_MINUTES = 120;

/**
 * Stores report playtime but never whether you consider a game started, so a
 * game with real hours on it would otherwise sit at 'unplayed' forever.
 *
 * Only promotes rows the user has never touched: `status_changed_at` is written
 * solely by the PATCH route, so a NULL there means the current status was
 * inferred rather than chosen. It is deliberately left NULL here — this is still
 * an inference, and a later sync should be free to keep managing it.
 *
 * Each promotion is recorded as activity, in the same transaction.
 *
 * Returns the number of games promoted.
 */
export function promoteStartedGames(now = new Date().toISOString()): number {
  const db = getDb();
  return db.transaction(() =>
    recordPromotions(
      db
        .prepare(
          `UPDATE games SET status = 'playing'
           WHERE status = 'unplayed' AND status_changed_at IS NULL
             AND playtime_minutes >= @threshold
           RETURNING id`,
        )
        .all({ threshold: PLAYED_THRESHOLD_MINUTES }) as { id: number }[],
      now,
    ),
  )();
}

/** Record a sync's promotions to Playing; returns how many there were. */
function recordPromotions(rows: { id: number }[], now: string): number {
  for (const { id } of rows)
    recordChange(gameRef(id), "status", "unplayed", "playing", "sync", now);
  return rows.length;
}

export function upsertSteamGames(
  games: SteamOwnedGame[],
  recent = new Set<number>(),
): {
  added: number;
  updated: number;
  promoted: number;
  merged: MergeNote[];
} {
  const db = getDb();
  const now = new Date().toISOString();
  let added = 0;
  let updated = 0;
  const merged: MergeNote[] = [];
  const insert = db.prepare(`
    INSERT INTO games (title, normalized_title, store, steam_appid, playtime_minutes, cover_url, last_synced)
    VALUES (@title, @norm, 'steam', @appid, @playtime, @cover, @now)
  `);
  const update = db.prepare(`
    UPDATE games SET steam_appid = @appid, playtime_minutes = @playtime,
      store = @store, cover_url = COALESCE(cover_url, @cover), last_synced = @now
    WHERE id = @id
  `);

  // The sync fills a missing cover with Steam's header art (session 12 records
  // where each cover came from; an existing one is never replaced).
  const hasCover = db.prepare("SELECT cover_url IS NOT NULL AS has FROM games WHERE id = ?");
  const coverStamp = { source: "steam", at: now, match: { by: "steam_appid" } } as const;

  const activity = db.prepare(`
    UPDATE games SET
      last_played_at = CASE WHEN last_played_at IS NULL OR last_played_at < @played THEN @played ELSE last_played_at END,
      recent_seen_at = CASE WHEN @recent THEN @now ELSE recent_seen_at END
    WHERE steam_appid = @appid`);
  const promoteRecent = db.prepare(`UPDATE games SET status='playing'
    WHERE status='unplayed' AND status_changed_at IS NULL AND recent_seen_at = ?
    RETURNING id`);
  const tx = db.transaction(() => {
    for (const g of games) {
      const norm = normalizeTitle(g.name);
      if (!norm) continue;
      const existing = findExistingGame({ normalizedTitle: norm, steamAppid: g.appid });
      const params = {
        appid: g.appid,
        playtime: g.playtime_forever,
        cover: steamCoverUrl(g.appid),
        now,
      };
      let id: number;
      if (existing) {
        id = existing.id;
        const hadCover = (hasCover.get(id) as { has: number }).has === 1;
        update.run({
          ...params,
          id,
          store: existing.store === "epic" ? "both" : existing.store,
        });
        if (existing.matchedBy === "title" && existing.store !== "steam") {
          merged.push({ title: g.name, into: existing.title, store: existing.store });
        }
        updated++;
        if (!hadCover) recordValue(id, "cover", coverStamp);
      } else {
        id = Number(insert.run({ ...params, title: g.name, norm }).lastInsertRowid);
        added++;
        recordValue(id, "cover", coverStamp);
      }
      recordPlaytime(gameRef(id), g.playtime_forever, now);
      const seconds = g.rtime_last_played ?? 0;
      const played =
        Number.isSafeInteger(seconds) && seconds > 0 && seconds <= Date.now() / 1000
          ? new Date(seconds * 1000).toISOString()
          : null;
      if (played || recent.has(g.appid))
        activity.run({ appid: g.appid, played, recent: Number(recent.has(g.appid)), now });
    }
    return (
      recordPromotions(promoteRecent.all(now) as { id: number }[], now) + promoteStartedGames(now)
    );
  });
  const promoted = tx();
  return { added, updated, promoted, merged };
}

export function upsertEpicGames(games: EpicGame[]): {
  added: number;
  updated: number;
  merged: MergeNote[];
} {
  const db = getDb();
  const now = new Date().toISOString();
  let added = 0;
  let updated = 0;
  const merged: MergeNote[] = [];
  const insert = db.prepare(`
    INSERT INTO games (title, normalized_title, store, epic_app_name, last_synced)
    VALUES (@title, @norm, 'epic', @appName, @now)
  `);
  const update = db.prepare(`
    UPDATE games SET epic_app_name = @appName, store = @store, last_synced = @now
    WHERE id = @id
  `);

  const tx = db.transaction(() => {
    for (const g of games) {
      const norm = normalizeTitle(g.title);
      if (!norm) continue;
      const existing = findExistingGame({ normalizedTitle: norm, epicAppName: g.appName || null });
      if (existing) {
        update.run({
          appName: g.appName || null,
          now,
          id: existing.id,
          store: existing.store === "steam" ? "both" : existing.store,
        });
        if (existing.matchedBy === "title" && existing.store !== "epic") {
          merged.push({ title: g.title, into: existing.title, store: existing.store });
        }
        updated++;
      } else {
        insert.run({ title: g.title, norm, appName: g.appName || null, now });
        added++;
      }
    }
  });
  tx();
  return { added, updated, merged };
}

export type ImportStore = "gog" | "itch" | "other";

/**
 * Upsert games pasted/imported from stores without an API integration.
 * A title already in the library (from any store) is left on its existing
 * store — only last_synced and a missing playtime are filled in.
 */
export function upsertImportedGames(
  games: ImportedGame[],
  store: ImportStore,
): { added: number; updated: number; promoted: number; merged: MergeNote[] } {
  const db = getDb();
  const now = new Date().toISOString();
  let added = 0;
  let updated = 0;
  const merged: MergeNote[] = [];
  const insert = db.prepare(`
    INSERT INTO games (title, normalized_title, store, playtime_minutes, last_synced)
    VALUES (@title, @norm, @store, @playtime, @now)
  `);
  const update = db.prepare(`
    UPDATE games SET playtime_minutes = @playtime, last_synced = @now WHERE id = @id
  `);

  const tx = db.transaction(() => {
    for (const g of games) {
      const norm = normalizeTitle(g.title);
      if (!norm) continue;
      // A pasted list carries no id at all, so the title is all there is to go
      // on — the one case where two same-named games can still collide.
      const existing = findExistingGame({ normalizedTitle: norm });
      if (existing) {
        update.run({
          id: existing.id,
          playtime: existing.playtime_minutes || (g.playtimeMinutes ?? 0),
          now,
        });
        if (existing.store !== store) {
          merged.push({ title: g.title, into: existing.title, store: existing.store });
        }
        updated++;
      } else {
        insert.run({ title: g.title, norm, store, playtime: g.playtimeMinutes ?? 0, now });
        added++;
      }
    }
  });
  tx();
  return { added, updated, promoted: promoteStartedGames(), merged };
}

/**
 * Platform as the filters offer it. The owner plays Wii and GameCube discs on
 * the same Wii, so the two consoles are one choice here even though each game
 * records its own.
 */
export type PlatformFilter = "pc" | "console";
export const PLATFORM_FILTERS: PlatformFilter[] = ["pc", "console"];

/**
 * Which games by who has them. `mine` is everything you can play tonight:
 * what you own plus what you've borrowed. It's what every view outside the
 * Library means by "your games", so borrowable shelf games never inflate a
 * backlog or a recommendation unless something asks for them.
 */
export type Availability = "mine" | "all" | "owned" | "borrowable" | "borrowed";
export const AVAILABILITIES: Availability[] = ["mine", "all", "owned", "borrowable", "borrowed"];

/**
 * The two ownership rules written as SQL, for the routes that count rather
 * than list. Each view picks one on purpose, and routes/ownership.test.ts pins
 * which view uses which:
 *
 * - `MINE_SQL`: what you can play tonight, owned or borrowed. Stats and the
 *   default recommendations.
 * - `OWN_GAMES_SQL`: only games you own, never a shelf game, even one at your
 *   place. Library and Friends exports, which are for sharing: a friend's
 *   discs aren't yours to list, and session 9's comparison relies on that.
 */
export const MINE_SQL = "ownership <> 'borrowable'";
export const OWN_GAMES_SQL = "store <> 'shelf'";

export interface GameFilters {
  store?: string;
  /** Left out, every platform. */
  platform?: PlatformFilter;
  /** Left out, every game: callers that mean "yours" say `mine`. */
  availability?: Availability;
  status?: string;
  genre?: string;
  tag?: string;
  maxLength?: number;
  minLength?: number;
  maxDifficulty?: number;
  minRating?: number;
  includeHidden?: boolean;
  search?: string;
  /** Only games snoozed or never recommended (lib/feedback.ts), as of now. */
  setAside?: boolean;
}

export type SortKey =
  | "title"
  | "rating"
  | "metacritic"
  | "length"
  | "difficulty"
  | "playtime"
  | "release"
  | "steam_reviews";

/** The same fallback order as effectiveRating in score.ts, less the personal rating. */
const RATING_SQL =
  "COALESCE(metacritic, steam_review_pct, igdb_critic_rating, rawg_rating * 20, igdb_user_rating)";

const SORT_SQL: Record<SortKey, string> = {
  title: "lower(title)",
  rating: RATING_SQL,
  metacritic: "metacritic",
  length: EFFECTIVE_SQL.hltb_main,
  difficulty: "COALESCE(difficulty_override, difficulty)",
  playtime: "playtime_minutes",
  release: EFFECTIVE_SQL.release_date,
  steam_reviews: "steam_review_pct",
};

export interface ListOptions {
  sort?: SortKey;
  dir?: "asc" | "desc";
  limit?: number;
  offset?: number;
}

function buildWhere(filters: GameFilters): { clause: string; params: Record<string, unknown> } {
  const where: string[] = [];
  const params: Record<string, unknown> = {};

  if (!filters.includeHidden) where.push("hidden = 0");
  if (filters.setAside) {
    where.push(SET_ASIDE_SQL);
    params.setAsideNow = new Date().toISOString();
  }
  if (filters.store) {
    // 'both' means steam+epic, so it matches either of those filters only.
    if (filters.store === "steam" || filters.store === "epic") {
      where.push("(store = @store OR store = 'both')");
    } else {
      where.push("store = @store");
    }
    params.store = filters.store;
  }
  if (filters.platform === "pc") where.push("platform = 'pc'");
  else if (filters.platform === "console") where.push("platform <> 'pc'");
  if (filters.availability === "mine") where.push(MINE_SQL);
  else if (filters.availability && filters.availability !== "all") {
    where.push("ownership = @ownership");
    params.ownership = filters.availability;
  }
  if (filters.status) {
    where.push("status = @status");
    params.status = filters.status;
  }
  if (filters.search) {
    // SQLite gives LIKE no escape character unless one is declared, so a % or _
    // typed into the search box was a wildcard rather than a character: "%" on
    // its own matched the entire library. Parameterized either way, so this was
    // never an injection — just a surprise for a title that needs one, and
    // "100%" and "Half-Life 2: Episode _" are both real names.
    //
    // All three characters go in one pass. Escaping the backslash separately
    // would then re-escape the backslashes the other two just added.
    where.push("title LIKE @search ESCAPE '\\'");
    params.search = `%${filters.search.replace(/[\\%_]/g, "\\$&")}%`;
  }
  if (filters.maxLength != null) {
    where.push(`${EFFECTIVE_SQL.hltb_main} <= @maxLength`);
    params.maxLength = filters.maxLength;
  }
  if (filters.minLength != null) {
    where.push(`${EFFECTIVE_SQL.hltb_main} >= @minLength`);
    params.minLength = filters.minLength;
  }
  if (filters.maxDifficulty != null) {
    where.push("COALESCE(difficulty_override, difficulty) <= @maxDifficulty");
    params.maxDifficulty = filters.maxDifficulty;
  }
  if (filters.minRating != null) {
    where.push(`${RATING_SQL} >= @minRating`);
    params.minRating = filters.minRating;
  }

  // genres/tags are JSON arrays; match case-insensitively via json_each.
  // Your corrections replace the fetched lists (lib/overrides.ts).
  if (filters.genre) {
    where.push(
      `EXISTS (SELECT 1 FROM json_each(${EFFECTIVE_SQL.genres}) WHERE lower(json_each.value) = lower(@genre))`,
    );
    params.genre = filters.genre;
  }
  if (filters.tag) {
    where.push(
      `EXISTS (SELECT 1 FROM json_each(${EFFECTIVE_SQL.tags}) WHERE lower(json_each.value) = lower(@tag))`,
    );
    params.tag = filters.tag;
  }

  return { clause: where.length ? "WHERE " + where.join(" AND ") : "", params };
}

export function listGames(filters: GameFilters = {}, options: ListOptions = {}): GameRow[] {
  const { clause, params } = buildWhere(filters);
  let sql = `SELECT * FROM games ${clause}`;
  if (options.sort) {
    const key = SORT_SQL[options.sort];
    const dir = options.dir === "asc" ? "ASC" : "DESC";
    // Nulls always sort last, regardless of direction.
    sql += ` ORDER BY (${key} IS NULL), ${key} ${dir}, id ASC`;
  }
  if (options.limit != null) {
    sql += " LIMIT @limit";
    params.limit = options.limit;
    if (options.offset != null) {
      sql += " OFFSET @offset";
      params.offset = options.offset;
    }
  }
  // With your corrections in place: everything downstream (scores, moods,
  // the taste model, the cards) reads these rows.
  return (getDb().prepare(sql).all(params) as GameRow[]).map(effective);
}

/** Number of games matching the filters (ignores limit/offset). */
export function countGames(filters: GameFilters = {}): number {
  const { clause, params } = buildWhere(filters);
  const row = getDb().prepare(`SELECT COUNT(*) AS n FROM games ${clause}`).get(params) as {
    n: number;
  };
  return row.n;
}
