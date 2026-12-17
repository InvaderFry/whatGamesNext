import Database from "better-sqlite3";
import fs from "node:fs";
import path from "node:path";
import { env } from "./env.js";

export type Store = "steam" | "epic" | "both" | "gog" | "itch" | "other" | "shelf";

/**
 * What a game runs on. Every store the app syncs is PC, so `pc` is what every
 * row was before the borrowed shelf existed. The console is kept per game even
 * though the filters offer Wii + GameCube as one choice: the owner plays both
 * on a Wii, but a card can still say which disc it is.
 */
export type Platform = "pc" | "wii" | "gamecube";
export const PLATFORMS: Platform[] = ["pc", "wii", "gamecube"];
export const CONSOLE_PLATFORMS: Platform[] = ["wii", "gamecube"];

/**
 * Whether the owner has the game. `borrowable` is on a friend's shelf and has
 * to be fetched; `borrowed` is at the owner's place now, so it's treated as
 * theirs until it goes back. Only shelf rows are ever anything but `owned`.
 */
export type Ownership = "owned" | "borrowable" | "borrowed";
export const OWNERSHIPS: Ownership[] = ["owned", "borrowable", "borrowed"];

/** How a game got onto the shelf. A refresh from IGDB (session 8b) only ever removes its own. */
export type ShelfSource = "igdb" | "pasted";

export interface GameRow {
  id: number;
  title: string;
  normalized_title: string;
  store: Store;
  steam_appid: number | null;
  epic_app_name: string | null;
  playtime_minutes: number;
  metacritic: number | null;
  /** Critic average from IGDB, 0–100. */
  igdb_critic_rating: number | null;
  /** IGDB members' rating, 0–100. */
  igdb_user_rating: number | null;
  igdb_id: number | null;
  /**
   * The game's Steam appid as IGDB knows it, for a game that wasn't synced
   * from Steam. Kept apart from steam_appid on purpose: that column means "you
   * own this on Steam" and drives store matching and merges, whereas this one
   * only says where to look up reviews and a Metacritic score.
   */
  steam_link_appid: number | null;
  rawg_id: number | null;
  rawg_rating: number | null;
  steam_review_pct: number | null;
  steam_review_count: number | null;
  hltb_main: number | null;
  hltb_extra: number | null;
  hltb_completionist: number | null;
  difficulty: number | null;
  difficulty_override: number | null;
  genres: string; // JSON string[]
  tags: string; // JSON string[]
  release_date: string | null;
  cover_url: string | null;
  status: "unplayed" | "playing" | "finished" | "abandoned";
  hidden: 0 | 1;
  enrich_status: "pending" | "done" | "failed";
  enrich_error: string | null;
  last_synced: string | null;
  status_changed_at: string | null;
  finished_at: string | null;
  /** 1-based position in the shortlist, or null when not shortlisted. */
  queue_position: number | null;
  /** Your own 1–10 score, which outranks critic ratings where it's set. */
  personal_rating: number | null;
  notes: string | null;
  progress_pct?: number | null;
  last_played_at?: string | null;
  recent_seen_at?: string | null;
  /**
   * Recommendation feedback (see lib/feedback.ts). `snoozed_until` is an ISO
   * time before which no recommend mode offers the game — Not tonight and Ask
   * me later both write it. `never_recommend` keeps it out of every mode for
   * good while leaving it in the Library, unlike `hidden`. `taste_feedback` is
   * More like this (1) or Less like this (-1), read by the taste model.
   */
  snoozed_until: string | null;
  never_recommend: 0 | 1;
  taste_feedback: -1 | 1 | null;
  platform: Platform;
  ownership: Ownership;
  /** When the disc came home; cleared when it goes back. */
  borrowed_at: string | null;
  /** Null for every game that isn't on the shelf. */
  shelf_source: ShelfSource | null;
  /**
   * Set the first time the disc comes home and never cleared, unlike
   * borrowed_at. A game you once borrowed is yours to keep track of, so an
   * IGDB refresh never removes it (lib/shelfIgdb.ts).
   */
  was_borrowed: 0 | 1;
  /**
   * A shelf game you picked by hand from Fill from IGDB's unrated list.
   * Separate from shelf_source, which says where the row came from and
   * decides whether its IGDB id is trusted: a picked game keeps 'igdb' and
   * its exact id, and this flag keeps a refresh from taking it off.
   */
  shelf_kept: 0 | 1;
  /**
   * Your corrections (lib/overrides.ts, session 13). Null means "no
   * correction": the provider value beside it is used. The provider columns
   * keep being refreshed underneath, so clearing one shows the latest
   * provider value. The list ones are JSON arrays, and `[]` is a correction
   * too ("no tags", "not multiplayer").
   */
  hltb_main_override: number | null;
  hltb_extra_override: number | null;
  hltb_completionist_override: number | null;
  release_date_override: string | null;
  genres_override: string | null;
  tags_override: string | null;
  /** Play modes are read from tags and genres, so correcting them is its own list. */
  play_modes_override: string | null;
}

let db: Database.Database | null = null;

export function getDb(): Database.Database {
  if (db) return db;
  fs.mkdirSync(env.dataDir, { recursive: true });
  db = new Database(path.join(env.dataDir, "games.db"));
  db.pragma("journal_mode = WAL");
  migrate(db);
  return db;
}

const STORE_CHECK = "store IN ('steam','epic','both','gog','itch','other','shelf')";

/**
 * The current shape of the games table, in one place so a rebuild can recreate
 * it exactly rather than regex-patching whatever the old database happened to
 * hold — patches compound badly once there is more than one of them.
 *
 * `normalized_title` is deliberately *not* UNIQUE. It used to be, and that
 * silently merged two genuinely different games that normalize the same — DOOM
 * (1993/2016), Prey (2006/2017). Rows are matched on a store id first now, and
 * on the title only where no id exists; see lib/library.ts.
 */
const GAMES_DDL = `
    CREATE TABLE IF NOT EXISTS games (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      title TEXT NOT NULL,
      normalized_title TEXT NOT NULL,
      store TEXT NOT NULL CHECK (${STORE_CHECK}),
      steam_appid INTEGER,
      epic_app_name TEXT,
      playtime_minutes INTEGER NOT NULL DEFAULT 0,
      metacritic INTEGER,
      igdb_critic_rating INTEGER,
      igdb_user_rating INTEGER,
      igdb_id INTEGER,
      steam_link_appid INTEGER,
      rawg_id INTEGER,
      rawg_rating REAL,
      steam_review_pct INTEGER,
      steam_review_count INTEGER,
      hltb_main REAL,
      hltb_extra REAL,
      hltb_completionist REAL,
      difficulty INTEGER,
      difficulty_override INTEGER,
      genres TEXT NOT NULL DEFAULT '[]',
      tags TEXT NOT NULL DEFAULT '[]',
      release_date TEXT,
      cover_url TEXT,
      status TEXT NOT NULL DEFAULT 'unplayed'
        CHECK (status IN ('unplayed','playing','finished','abandoned')),
      hidden INTEGER NOT NULL DEFAULT 0,
      enrich_status TEXT NOT NULL DEFAULT 'pending'
        CHECK (enrich_status IN ('pending','done','failed')),
      enrich_error TEXT,
      last_synced TEXT,
      status_changed_at TEXT,
      finished_at TEXT,
      queue_position INTEGER,
      personal_rating INTEGER CHECK (personal_rating IS NULL OR personal_rating BETWEEN 1 AND 10),
      notes TEXT,
      progress_pct INTEGER CHECK(progress_pct BETWEEN 0 AND 100),
      last_played_at TEXT,
      recent_seen_at TEXT,
      snoozed_until TEXT,
      never_recommend INTEGER NOT NULL DEFAULT 0,
      taste_feedback INTEGER CHECK (taste_feedback IS NULL OR taste_feedback IN (-1, 1)),
      platform TEXT NOT NULL DEFAULT 'pc' CHECK (platform IN ('pc','wii','gamecube')),
      ownership TEXT NOT NULL DEFAULT 'owned'
        CHECK (ownership IN ('owned','borrowable','borrowed')),
      borrowed_at TEXT,
      shelf_source TEXT CHECK (shelf_source IS NULL OR shelf_source IN ('igdb','pasted')),
      was_borrowed INTEGER NOT NULL DEFAULT 0,
      shelf_kept INTEGER NOT NULL DEFAULT 0,
      hltb_main_override REAL,
      hltb_extra_override REAL,
      hltb_completionist_override REAL,
      release_date_override TEXT,
      genres_override TEXT,
      tags_override TEXT,
      play_modes_override TEXT
    );
`;

/**
 * Plain indexes, not unique ones. The upserts already refuse to create a second
 * row for an id they have seen, and a CREATE UNIQUE INDEX that trips over some
 * legacy database would take the whole app down at startup — a migration should
 * fail as soft as the scrapers do.
 */
const GAMES_INDEXES = `
    CREATE INDEX IF NOT EXISTS idx_games_store ON games(store);
    CREATE INDEX IF NOT EXISTS idx_games_enrich ON games(enrich_status);
    CREATE INDEX IF NOT EXISTS idx_games_norm ON games(normalized_title);
    CREATE INDEX IF NOT EXISTS idx_games_steam_appid ON games(steam_appid);
    CREATE INDEX IF NOT EXISTS idx_games_epic_app ON games(epic_app_name);
    CREATE INDEX IF NOT EXISTS idx_games_ownership ON games(ownership);
    -- Fill from IGDB looks every catalogue entry up by id: without this, a
    -- plan against a full shelf scans the table once per entry (0.8s for
    -- 5,000 entries against 4,400 rows; measured, see the 8b notes).
    CREATE INDEX IF NOT EXISTS idx_games_igdb ON games(igdb_id);
`;

function columnsOf(db: Database.Database, table: string): string[] {
  return (db.pragma(`table_info(${table})`) as { name: string }[]).map((c) => c.name);
}

/**
 * SQLite can't drop a UNIQUE constraint or alter a CHECK in place, so the table
 * is rebuilt from GAMES_DDL and the rows copied across.
 *
 * The copy names its columns instead of `SELECT *`: columns added by ALTER land
 * at the end of the old table in the order they were added, and a mismatch
 * there would quietly write playtime into a rating rather than fail.
 */
function rebuildGamesTable(db: Database.Database) {
  db.transaction(() => {
    db.exec("ALTER TABLE games RENAME TO games_old");
    db.exec(GAMES_DDL);
    const old = new Set(columnsOf(db, "games_old"));
    const shared = columnsOf(db, "games").filter((c) => old.has(c));
    db.exec(`INSERT INTO games (${shared.join(", ")}) SELECT ${shared.join(", ")} FROM games_old`);
    // Indexes follow a renamed table, so their names are still taken until the
    // old table is gone — creating them any earlier would silently no-op.
    db.exec("DROP TABLE games_old");
    db.exec(GAMES_INDEXES);
  })();
}

function migrate(db: Database.Database) {
  db.exec(`
    ${GAMES_DDL}
    CREATE TABLE IF NOT EXISTS sync_meta (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );
    -- Saved Recommend configurations (lib/presets.ts). The id keeps them in
    -- the order you made them; names are unique however they're capitalised.
    CREATE TABLE IF NOT EXISTS presets (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL UNIQUE COLLATE NOCASE,
      config TEXT NOT NULL
    );
    -- Games taken off the borrowed shelf because the friend doesn't have them
    -- (lib/shelf.ts). The row itself is deleted; this is what stops a re-paste
    -- or an IGDB refresh bringing it straight back. Matched on the IGDB id
    -- when there is one, otherwise on the title within the same console.
    CREATE TABLE IF NOT EXISTS shelf_removed (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      title TEXT NOT NULL,
      normalized_title TEXT NOT NULL,
      platform TEXT NOT NULL,
      igdb_id INTEGER,
      shelf_source TEXT NOT NULL,
      removed_at TEXT NOT NULL
    );
    -- What changed and when (lib/activity.ts, session 11). Cumulative playtime
    -- can't rebuild the past, so this is the only history the app has. Rows
    -- copy the game's title and platform and have no foreign key: a shelf
    -- removal deletes the game, and its history should outlive it. \`key\` is
    -- random and stable, so restoring one backup twice adds nothing the
    -- second time. The store and IGDB ids are what a restore finds the game
    -- by: two games can share a title (DOOM 1993 and 2016 on Steam).
    CREATE TABLE IF NOT EXISTS activity (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      key TEXT NOT NULL UNIQUE,
      game_id INTEGER,
      title TEXT NOT NULL,
      normalized_title TEXT NOT NULL,
      platform TEXT NOT NULL,
      steam_appid INTEGER,
      epic_app_name TEXT,
      igdb_id INTEGER,
      kind TEXT NOT NULL CHECK (kind IN ('playtime','status','progress')),
      source TEXT NOT NULL CHECK (source IN ('sync','manual')),
      observed_at TEXT NOT NULL,
      minutes INTEGER,
      since_at TEXT,
      from_value TEXT,
      to_value TEXT,
      finished_at TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_activity_observed ON activity(observed_at);
    CREATE INDEX IF NOT EXISTS idx_activity_game ON activity(game_id);
    -- Where each enriched fact on a game came from and when that source last
    -- answered (lib/provenance.ts, session 12). One row per game, field and
    -- source; a merged list like tags has a row for each source in it, with
    -- \`entries\` (JSON) holding the stored entries that source is credited with.
    -- Re-derivable by a refresh, so not backed up. \`source\` is 'unknown' only
    -- for a list that kept values stored before tracking began.
    CREATE TABLE IF NOT EXISTS metadata_sources (
      game_id INTEGER NOT NULL,
      field TEXT NOT NULL,
      source TEXT NOT NULL,
      answered_at TEXT,
      matched_by TEXT,
      matched_name TEXT,
      match_similarity REAL,
      entries TEXT,
      PRIMARY KEY (game_id, field, source)
    );
    -- The last lifetime playtime a sync saw for each game, which the next one
    -- measures from. Not history, so not backed up: after a fresh start the
    -- first sync simply sets new baselines.
    CREATE TABLE IF NOT EXISTS activity_baseline (
      game_id INTEGER PRIMARY KEY,
      playtime_minutes INTEGER NOT NULL,
      observed_at TEXT NOT NULL
    );
  `);
  // When recording started, for Settings and for session 16 to say where
  // history begins. Set once, the first time this build opens the database.
  db.prepare("INSERT OR IGNORE INTO sync_meta (key, value) VALUES ('activity_since', ?)").run(
    new Date().toISOString(),
  );

  // Playtime entries say since when their minutes were counted (session 16):
  // the sync before, which saw the same game. Entries from before this column
  // have none and are labelled by the day they were seen.
  if (!columnsOf(db, "activity").includes("since_at"))
    db.exec("ALTER TABLE activity ADD COLUMN since_at TEXT");

  // Older databases: add columns introduced after the initial schema. This runs
  // before any rebuild so the copy below has every column to copy.
  const cols = columnsOf(db, "games");
  if (!cols.includes("status_changed_at"))
    db.exec("ALTER TABLE games ADD COLUMN status_changed_at TEXT");
  if (!cols.includes("finished_at")) db.exec("ALTER TABLE games ADD COLUMN finished_at TEXT");
  if (!cols.includes("queue_position"))
    db.exec("ALTER TABLE games ADD COLUMN queue_position INTEGER");
  // No CHECK on the added column: SQLite can't attach one via ALTER, and the
  // route validates the range anyway. New databases get it from the schema above.
  if (!cols.includes("personal_rating"))
    db.exec("ALTER TABLE games ADD COLUMN personal_rating INTEGER");
  if (!cols.includes("progress_pct")) db.exec("ALTER TABLE games ADD COLUMN progress_pct INTEGER");
  if (!cols.includes("last_played_at")) db.exec("ALTER TABLE games ADD COLUMN last_played_at TEXT");
  if (!cols.includes("recent_seen_at")) db.exec("ALTER TABLE games ADD COLUMN recent_seen_at TEXT");
  if (!cols.includes("notes")) db.exec("ALTER TABLE games ADD COLUMN notes TEXT");
  if (!cols.includes("snoozed_until")) db.exec("ALTER TABLE games ADD COLUMN snoozed_until TEXT");
  if (!cols.includes("never_recommend"))
    db.exec("ALTER TABLE games ADD COLUMN never_recommend INTEGER NOT NULL DEFAULT 0");
  if (!cols.includes("taste_feedback"))
    db.exec("ALTER TABLE games ADD COLUMN taste_feedback INTEGER");
  for (const col of ["igdb_critic_rating", "igdb_user_rating", "igdb_id", "steam_link_appid"]) {
    if (!cols.includes(col)) db.exec(`ALTER TABLE games ADD COLUMN ${col} INTEGER`);
  }
  // Every game before the shelf was a PC game you owned, which is what the
  // defaults say. The store CHECK below gains 'shelf', so the rebuild that
  // follows puts the CHECKs on these columns too.
  if (!cols.includes("platform"))
    db.exec("ALTER TABLE games ADD COLUMN platform TEXT NOT NULL DEFAULT 'pc'");
  if (!cols.includes("ownership"))
    db.exec("ALTER TABLE games ADD COLUMN ownership TEXT NOT NULL DEFAULT 'owned'");
  if (!cols.includes("borrowed_at")) db.exec("ALTER TABLE games ADD COLUMN borrowed_at TEXT");
  if (!cols.includes("shelf_source")) db.exec("ALTER TABLE games ADD COLUMN shelf_source TEXT");
  if (!cols.includes("was_borrowed")) {
    db.exec("ALTER TABLE games ADD COLUMN was_borrowed INTEGER NOT NULL DEFAULT 0");
    // A disc at home now has been borrowed. One already returned can't be
    // told apart from one never borrowed, which is why the column exists.
    db.exec("UPDATE games SET was_borrowed = 1 WHERE ownership = 'borrowed'");
  }
  if (!cols.includes("shelf_kept")) {
    db.exec("ALTER TABLE games ADD COLUMN shelf_kept INTEGER NOT NULL DEFAULT 0");
  }
  // Corrections (session 13). No CHECKs to add, so plain ALTERs will do.
  for (const col of ["hltb_main_override", "hltb_extra_override", "hltb_completionist_override"]) {
    if (!cols.includes(col)) db.exec(`ALTER TABLE games ADD COLUMN ${col} REAL`);
  }
  for (const col of [
    "release_date_override",
    "genres_override",
    "tags_override",
    "play_modes_override",
  ]) {
    if (!cols.includes(col)) db.exec(`ALTER TABLE games ADD COLUMN ${col} TEXT`);
  }
  // A database opened by the first draft of session 12 has the table without it.
  const sourceCols = (
    db.prepare("PRAGMA table_info(metadata_sources)").all() as { name: string }[]
  ).map((c) => c.name);
  if (!sourceCols.includes("entries")) {
    db.exec("ALTER TABLE metadata_sources ADD COLUMN entries TEXT");
  }

  // Older shapes that need the table rebuilt: a store CHECK without 'gog' (only
  // steam/epic/both) or without 'shelf', and one where normalized_title was UNIQUE.
  const schema = db
    .prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'games'")
    .get() as { sql: string };
  const staleStoreCheck = !schema.sql.includes("'shelf'");
  const uniqueTitle = /normalized_title\s+TEXT\s+NOT\s+NULL\s+UNIQUE/i.test(schema.sql);
  if (staleStoreCheck || uniqueTitle) rebuildGamesTable(db);

  db.exec(GAMES_INDEXES);
}

/** For tests: use an in-memory database. */
export function setDbForTests(testDb: Database.Database) {
  migrate(testDb);
  db = testDb;
}
