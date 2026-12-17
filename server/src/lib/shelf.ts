import { CONSOLE_PLATFORMS, getDb, type GameRow, type Platform, type ShelfSource } from "../db.js";
import { findExistingGame } from "./library.js";
import { parseImportText } from "./import.js";
import { normalizeTitle } from "./match.js";
import { compactQueue } from "./queue.js";
import { forgetSources } from "./provenance.js";

/**
 * The borrowed shelf: games a friend owns and lends out, kept apart from the
 * games you own (docs/plans/2026-12-work-plan.md, session 8a).
 *
 * A shelf game is a row with `store = 'shelf'`, a console `platform`, and an
 * `ownership` of `borrowable` (still at the friend's) or `borrowed` (at yours
 * now). Borrowing is deliberately separate from playing: you can bring five
 * discs home and start one, so neither Borrow nor Return touches the status.
 */

export class ShelfError extends Error {
  constructor(
    message: string,
    readonly status: 400 | 404 | 409 = 400,
  ) {
    super(message);
  }
}

export function isConsole(value: unknown): value is Platform {
  return CONSOLE_PLATFORMS.includes(value as Platform);
}

/** One pasted title that's already a PC game you own, so it's skipped unless you keep both. */
export interface OwnedMatch {
  title: string;
  /** The title of the PC game it matched, as your library spells it. */
  owned: string;
}

export interface ShelfImportPlan {
  platform: Platform;
  /** Titles that would be added to the shelf. */
  add: string[];
  /** Already on the shelf for this console, so left alone. */
  onShelf: string[];
  /** Taken off the shelf before; Settings → Removed from shelf brings them back. */
  removed: string[];
  /** Owned on PC: skipped unless named in `keepConsole`. */
  ownedOnPc: OwnedMatch[];
}

/**
 * What pasting `text` onto the `platform` shelf would do. Writes nothing.
 *
 * Titles are matched the way every pasted import is, on the normalized title,
 * and only within one platform at a time (see `findExistingGame`). The same
 * title twice in one paste is one game: the first spelling wins.
 */
export function planShelfImport(text: string, platform: Platform): ShelfImportPlan {
  if (!isConsole(platform)) throw new ShelfError("platform must be wii or gamecube");
  const db = getDb();
  const removedQuery = db.prepare(
    "SELECT 1 FROM shelf_removed WHERE normalized_title = ? AND platform = ? LIMIT 1",
  );
  const plan: ShelfImportPlan = { platform, add: [], onShelf: [], removed: [], ownedOnPc: [] };
  const seen = new Set<string>();
  for (const { title } of parseImportText(text)) {
    const norm = normalizeTitle(title);
    if (!norm || seen.has(norm)) continue;
    seen.add(norm);
    if (findExistingGame({ normalizedTitle: norm, platform })) {
      plan.onShelf.push(title);
    } else if (removedQuery.get(norm, platform)) {
      plan.removed.push(title);
    } else {
      const owned = findExistingGame({ normalizedTitle: norm });
      if (owned) plan.ownedOnPc.push({ title, owned: owned.title });
      else plan.add.push(title);
    }
  }
  return plan;
}

export interface ShelfImportResult {
  added: number;
  /** PC games you also wanted on the shelf, counted within `added`. */
  keptAlongsidePc: number;
  skipped: number;
}

/**
 * Paste titles onto the shelf. `keepConsole` names titles from the plan's
 * `ownedOnPc` that should go on the shelf as well, for when the console
 * version is the point (Resident Evil 4 with a Wii Remote). Running the same
 * paste again adds nothing: every title is then `onShelf`.
 */
export function importShelfTitles(
  text: string,
  platform: Platform,
  keepConsole: string[] = [],
): ShelfImportResult {
  const plan = planShelfImport(text, platform);
  const keep = new Set(keepConsole.map(normalizeTitle));
  const kept = plan.ownedOnPc.filter((m) => keep.has(normalizeTitle(m.title))).map((m) => m.title);
  const titles = [...plan.add, ...kept];
  const now = new Date().toISOString();
  const insert = getDb().prepare(`
    INSERT INTO games (title, normalized_title, store, platform, ownership, shelf_source, last_synced)
    VALUES (@title, @norm, 'shelf', @platform, 'borrowable', 'pasted', @now)
  `);
  getDb().transaction(() => {
    for (const title of titles) {
      insert.run({ title, norm: normalizeTitle(title), platform, now });
    }
  })();
  const total = plan.add.length + plan.onShelf.length + plan.removed.length + plan.ownedOnPc.length;
  return { added: titles.length, keptAlongsidePc: kept.length, skipped: total - titles.length };
}

function shelfGame(id: number): GameRow {
  const game = getDb().prepare("SELECT * FROM games WHERE id = ?").get(id) as GameRow | undefined;
  if (!game) throw new ShelfError("game not found", 404);
  if (game.store !== "shelf") throw new ShelfError("that game isn't on the borrowed shelf");
  return game;
}

function reread(id: number): GameRow {
  return getDb().prepare("SELECT * FROM games WHERE id = ?").get(id) as GameRow;
}

/** The disc came home. Status is left alone: borrowing isn't starting. */
export function borrowGame(id: number): GameRow {
  const game = shelfGame(id);
  if (game.ownership === "borrowed") return game;
  getDb()
    .prepare(
      "UPDATE games SET ownership = 'borrowed', borrowed_at = ?, was_borrowed = 1 WHERE id = ?",
    )
    .run(new Date().toISOString(), id);
  return reread(id);
}

/**
 * Several discs came home at once: the To borrow list on the Shortlist page.
 * All or nothing, so a stale list naming a game no longer on the shelf
 * borrows none of them. Discs already here keep their borrowed date.
 */
export function borrowGames(ids: number[]): number {
  const db = getDb();
  return db.transaction(() => {
    let borrowed = 0;
    for (const id of ids) {
      if (shelfGame(id).ownership === "borrowable") {
        borrowGame(id);
        borrowed++;
      }
    }
    return borrowed;
  })();
}

/**
 * The disc went back. Status, progress and notes all stay, so borrowing it
 * again picks up where you left off; what changes is that a game you can't
 * play leaves Continue playing and the default recommendations.
 */
export function returnGame(id: number): GameRow {
  const game = shelfGame(id);
  if (game.ownership === "borrowable") return game;
  getDb()
    .prepare("UPDATE games SET ownership = 'borrowable', borrowed_at = NULL WHERE id = ?")
    .run(id);
  return reread(id);
}

/**
 * Take a game off the shelf because the friend doesn't have it. The row goes,
 * and a note of it stays so a re-paste or a refresh doesn't bring it back.
 */
export function removeFromShelf(id: number): void {
  const game = shelfGame(id);
  const db = getDb();
  db.transaction(() => {
    db.prepare(
      `INSERT INTO shelf_removed (title, normalized_title, platform, igdb_id, shelf_source, removed_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
    ).run(
      game.title,
      game.normalized_title,
      game.platform,
      game.igdb_id,
      game.shelf_source ?? "pasted",
      new Date().toISOString(),
    );
    db.prepare("DELETE FROM games WHERE id = ?").run(id);
    forgetSources(id);
    // The shortlist moves by swapping neighbours, so a gap where this game sat
    // would leave the one below it unable to move up.
    if (game.queue_position != null) compactQueue(db);
  })();
}

export interface RemovedShelfGame {
  id: number;
  title: string;
  platform: Platform;
  removed_at: string;
}

export function listRemoved(): RemovedShelfGame[] {
  return getDb()
    .prepare(
      "SELECT id, title, platform, removed_at FROM shelf_removed ORDER BY title COLLATE NOCASE",
    )
    .all() as RemovedShelfGame[];
}

/**
 * Undo a removal: the game goes back on the shelf as a fresh, borrowable
 * entry. What it carried before was deleted with it (the removal asks first),
 * so enrichment fills it in again.
 */
export function restoreRemoved(removedId: number): GameRow {
  const db = getDb();
  const entry = db.prepare("SELECT * FROM shelf_removed WHERE id = ?").get(removedId) as
    | {
        title: string;
        normalized_title: string;
        platform: Platform;
        igdb_id: number | null;
        shelf_source: ShelfSource;
      }
    | undefined;
  if (!entry) throw new ShelfError("that game isn't in the removed list", 404);
  return db.transaction(() => {
    db.prepare("DELETE FROM shelf_removed WHERE id = ?").run(removedId);
    const existing = findExistingGame({
      normalizedTitle: entry.normalized_title,
      platform: entry.platform,
    });
    if (existing) return reread(existing.id);
    const { lastInsertRowid } = db
      .prepare(
        `INSERT INTO games (title, normalized_title, store, platform, ownership, shelf_source, igdb_id, last_synced)
         VALUES (?, ?, 'shelf', ?, 'borrowable', ?, ?, ?)`,
      )
      .run(
        entry.title,
        entry.normalized_title,
        entry.platform,
        entry.shelf_source,
        entry.igdb_id,
        new Date().toISOString(),
      );
    return reread(Number(lastInsertRowid));
  })();
}

/** How big the shelf is, for Settings. */
export function shelfCounts(): { borrowable: number; borrowed: number; removed: number } {
  const db = getDb();
  const row = db
    .prepare(
      `SELECT SUM(CASE WHEN ownership = 'borrowable' THEN 1 ELSE 0 END) AS borrowable,
              SUM(CASE WHEN ownership = 'borrowed' THEN 1 ELSE 0 END) AS borrowed
       FROM games WHERE store = 'shelf'`,
    )
    .get() as { borrowable: number | null; borrowed: number | null };
  const removed = (db.prepare("SELECT COUNT(*) AS n FROM shelf_removed").get() as { n: number }).n;
  return { borrowable: row.borrowable ?? 0, borrowed: row.borrowed ?? 0, removed };
}
