import { createHash, randomBytes } from "node:crypto";
import { getDb, type GameRow, type Platform } from "../db.js";
import { IGDB_PLATFORM, type IgdbCatalogueGame } from "../sources/igdb.js";
import { AUTHORED_FILTER } from "./backup.js";
import { findExistingGame } from "./library.js";
import { normalizeTitle } from "./match.js";
import { ShelfError, type OwnedMatch } from "./shelf.js";
import { forgetSources, recordValue } from "./provenance.js";

/**
 * Filling the borrowed shelf from IGDB (docs/plans/2026-12-work-plan.md,
 * session 8b): every retail Wii and GameCube disc released in North America,
 * above a rating cutoff, without disturbing anything you've touched.
 *
 * Three steps, kept apart so each can be tested on its own:
 *
 *   1. `classifyCatalogue` reads IGDB's entries and decides, per console,
 *      whether each is a disc that belongs on the shelf, one that doesn't, or
 *      one IGDB can't place with confidence (Needs review).
 *   2. `planShelfFill` compares the accepted discs with the shelf as it is and
 *      says what Apply would change. It writes nothing.
 *   3. `applyShelfFill` re-plans and writes, refusing if the plan moved since
 *      the preview, the way a restore does.
 *
 * None of the IGDB rules below has been checked against a live response yet:
 * the sandbox this was built in had no IGDB keys, so they rest on IGDB's
 * documentation and hand-written fixtures. The first real run should be read
 * against the Needs review list (see the session notes).
 */

/** Which console an IGDB platform id is, for the two the shelf holds. */
const CONSOLE_OF = new Map<number, Platform>(
  Object.entries(IGDB_PLATFORM).map(([platform, id]) => [id, platform as Platform]),
);

/**
 * IGDB's game types, by the name its game_types table gives and by the number
 * the older `category` enum used (the docs list main_game 0 … update 14).
 *
 * Ports, remakes, remasters and expanded editions are in on purpose: a great
 * many Wii and GameCube discs are ports (Resident Evil 4, Okami), and leaving
 * them out would empty half the shelf. A standalone expansion ships on its own
 * disc too. A fork is unusual enough to want a look.
 */
const ACCEPTED_TYPES = new Set([
  "main game",
  "standalone expansion",
  "remake",
  "remaster",
  "expanded game",
  "port",
]);
const REJECTED_TYPES = new Set([
  "dlc",
  "dlc addon",
  "expansion",
  "bundle",
  "mod",
  "episode",
  "season",
  "pack",
  "update",
]);
const CATEGORY_NAMES = [
  "main game",
  "dlc addon",
  "expansion",
  "bundle",
  "standalone expansion",
  "mod",
  "episode",
  "season",
  "remake",
  "remaster",
  "expanded game",
  "port",
  "fork",
  "pack",
  "update",
];

/**
 * IGDB has no platform for WiiWare or the Virtual Console: both are listed as
 * plain Wii releases. Community keywords are the one explicit marker, so a
 * game carrying one of these is a download, not a disc.
 */
const DOWNLOAD_KEYWORDS: Array<[RegExp, string]> = [
  [/\bwii ?ware\b/i, "WiiWare (a download, not a disc)"],
  [/\bvirtual console\b/i, "Virtual Console (a download, not a disc)"],
];

/**
 * Platforms from before the GameCube's generation: NES 18, SNES 19, N64 4,
 * Mega Drive/Genesis 29, Master System 64, TurboGrafx-16 86, Neo Geo AES 80,
 * Arcade 52, Commodore 64 15, MSX 27, MSX2 53, Famicom 99, Super Famicom 58.
 * Those are the systems the Wii's Virtual Console sold. A Virtual Console
 * release is filed as a Wii release date on the original game's entry, whereas
 * a retail compilation or remake gets an entry of its own. So an entry that
 * came out on one of these before the Wii existed, and on the Wii as well, is
 * the download.
 */
const VIRTUAL_CONSOLE_SOURCES = new Set([18, 19, 4, 29, 64, 86, 80, 52, 15, 27, 53, 99, 58]);
/** The Wii's North American launch, 19 November 2006. */
const WII_LAUNCH = Date.UTC(2006, 10, 19) / 1000;

/**
 * The years each console's discs were sold, for a release IGDB dates
 * worldwide only. The first real run (8b.1) found 900-odd entries with no
 * North American date, nearly all real North American discs, so a worldwide
 * date inside these years counts. The start is the Japanese launch, since a
 * worldwide date is often the first release anywhere; the end allows a year
 * past the last North American retail disc (Madden NFL 08 on the GameCube in
 * 2007, Just Dance 2020 on the Wii in 2019). Later than that is homebrew.
 */
const RETAIL_YEARS: Record<"wii" | "gamecube", { from: number; to: number }> = {
  gamecube: { from: Date.UTC(2001, 8, 14) / 1000, to: Date.UTC(2009, 0, 1) / 1000 },
  wii: { from: Date.UTC(2006, 10, 19) / 1000, to: Date.UTC(2021, 0, 1) / 1000 },
};

/** IGDB's release regions: the deprecated enum and the table that replaced it share ids. */
const NORTH_AMERICA = 2;
const WORLDWIDE = 8;

/** Game statuses that mean the game never came out. */
const UNRELEASED_STATUSES = new Set([6, 7]); // cancelled, rumored
const UNRELEASED_STATUS_NAMES = new Set(["cancelled", "rumored"]);

/** A disc that belongs on the shelf, if it clears the rating cutoff. */
export interface ShelfCandidate {
  igdbId: number;
  platform: Platform;
  /** The North American title where IGDB has one. */
  title: string;
  /** Other spellings to match a pasted game on: IGDB's own name. */
  altTitles: string[];
  /** Critic score, else player score, 0–100; null when IGDB has neither. */
  rating: number | null;
  criticRating: number | null;
  userRating: number | null;
  /** The North American release on this console, YYYY-MM-DD, else the worldwide one. */
  releaseDate: string | null;
  /**
   * IGDB dates it worldwide only, so it may be a disc sold only in Europe or
   * Japan. The preview counts these so you know to look.
   */
  worldwideOnly: boolean;
}

export interface ShelfReviewEntry {
  igdbId: number;
  title: string;
  platform: Platform;
  reason: string;
}

export interface ClassifiedCatalogue {
  accepted: ShelfCandidate[];
  review: ShelfReviewEntry[];
  /** Left out, with the reason, for tests and for counting. */
  rejected: ShelfReviewEntry[];
}

function typeName(game: IgdbCatalogueGame): string | null {
  const t = game.game_type;
  if (t && typeof t === "object" && typeof t.type === "string") {
    return t.type
      .toLowerCase()
      .replace(/[^a-z ]+/g, " ")
      .replace(/\s+/g, " ")
      .trim();
  }
  // Unexpanded, or an entry that only has the older field: both are numbers
  // from the same list.
  const n = typeof t === "number" ? t : (game.category ?? null);
  return n == null ? null : (CATEGORY_NAMES[n] ?? `type ${n}`);
}

function neverReleased(game: IgdbCatalogueGame): boolean {
  const s = game.game_status;
  if (s && typeof s === "object" && typeof s.status === "string") {
    return UNRELEASED_STATUS_NAMES.has(s.status.toLowerCase());
  }
  const n = typeof s === "number" ? s : game.status;
  return n != null && UNRELEASED_STATUSES.has(n);
}

function regionOf(release: NonNullable<IgdbCatalogueGame["release_dates"]>[number]): number | null {
  const r = release.release_region;
  if (r && typeof r === "object" && typeof r.id === "number") return r.id;
  if (r && typeof r === "object" && typeof r.region === "string") {
    const name = r.region.toLowerCase().replace(/[^a-z]/g, "");
    if (name === "northamerica") return NORTH_AMERICA;
    if (name === "worldwide") return WORLDWIDE;
    return -1;
  }
  if (typeof r === "number") return r;
  return release.region ?? null;
}

function isoDate(unixSeconds: number | undefined): string | null {
  if (unixSeconds == null) return null;
  const d = new Date(unixSeconds * 1000);
  return Number.isNaN(d.getTime()) ? null : d.toISOString().slice(0, 10);
}

/**
 * The name to show: a North American localization, else an alternative name
 * IGDB labels as the American one, else IGDB's main name (which is usually
 * the English title anyway).
 */
function northAmericanTitle(game: IgdbCatalogueGame): string {
  for (const loc of game.game_localizations ?? []) {
    const region = `${loc.region?.name ?? ""} ${loc.region?.identifier ?? ""}`;
    if (loc.name?.trim() && /north america|\bna\b|en_us/i.test(region)) return loc.name.trim();
  }
  for (const alt of game.alternative_names ?? []) {
    if (alt.name?.trim() && /north america|american|\bus\b|\busa\b/i.test(alt.comment ?? "")) {
      return alt.name.trim();
    }
  }
  return game.name.trim();
}

const round = (n: number | undefined) => (n == null ? null : Math.round(n));

/**
 * Sort IGDB's Wii and GameCube entries into discs for the shelf, entries to
 * leave out, and entries to look at by hand. A game on both consoles is judged
 * once per console: it may have come out on the GameCube in North America and
 * on the Wii only in Japan.
 */
export function classifyCatalogue(games: IgdbCatalogueGame[]): ClassifiedCatalogue {
  const out: ClassifiedCatalogue = { accepted: [], review: [], rejected: [] };
  for (const game of games) {
    const title = northAmericanTitle(game);
    const consoles = new Set<Platform>();
    for (const id of game.platforms ?? []) {
      const c = CONSOLE_OF.get(id);
      if (c) consoles.add(c);
    }
    for (const r of game.release_dates ?? []) {
      const c = r.platform == null ? undefined : CONSOLE_OF.get(r.platform);
      if (c) consoles.add(c);
    }

    const kind = typeName(game);
    const keywords = (game.keywords ?? []).map((k) => k.name ?? "");
    const download = DOWNLOAD_KEYWORDS.find(([re]) => keywords.some((k) => re.test(k)));

    for (const platform of consoles) {
      const entry = { igdbId: game.id, title, platform };
      const reject = (reason: string) => out.rejected.push({ ...entry, reason });
      const review = (reason: string) => out.review.push({ ...entry, reason });

      if (kind == null) {
        review("IGDB doesn't say what kind of release it is");
        continue;
      }
      if (REJECTED_TYPES.has(kind)) {
        reject(`not a game of its own (${kind})`);
        continue;
      }
      if (!ACCEPTED_TYPES.has(kind)) {
        review(`IGDB calls it a ${kind}`);
        continue;
      }
      if (neverReleased(game)) {
        reject("never released");
        continue;
      }
      // WiiWare and the Virtual Console only ever existed on the Wii, so a
      // keyword about either says nothing about a GameCube disc.
      if (download && platform === "wii") {
        reject(download[1]);
        continue;
      }
      if (
        platform === "wii" &&
        game.first_release_date != null &&
        game.first_release_date < WII_LAUNCH &&
        (game.platforms ?? []).some((p) => VIRTUAL_CONSOLE_SOURCES.has(p))
      ) {
        reject("Virtual Console (a download, not a disc)");
        continue;
      }

      const releases = (game.release_dates ?? []).filter(
        (r) => r.platform === IGDB_PLATFORM[platform as "wii" | "gamecube"],
      );
      let na = releases.find((r) => regionOf(r) === NORTH_AMERICA);
      const worldwideOnly = !na;
      if (!na) {
        const worldwide = releases.filter((r) => regionOf(r) === WORLDWIDE);
        if (!releases.length) {
          review("IGDB has no release date for this console");
          continue;
        }
        if (!worldwide.length) {
          reject("no North American release on this console");
          continue;
        }
        const dated = worldwide
          .filter((r) => r.date != null)
          .sort((a, b) => (a.date ?? 0) - (b.date ?? 0));
        if (!dated.length) {
          review("IGDB gives a worldwide release with no date");
          continue;
        }
        const years = RETAIL_YEARS[platform as "wii" | "gamecube"];
        const inYears = dated.find((r) => r.date! >= years.from && r.date! < years.to);
        if (!inYears) {
          reject(
            dated[0].date! >= years.to
              ? "released worldwide after the console's retail years (homebrew)"
              : "released worldwide before the console came out",
          );
          continue;
        }
        na = inYears;
      }

      const critic = round(game.aggregated_rating);
      const user = round(game.rating);
      out.accepted.push({
        ...entry,
        altTitles: game.name.trim() !== title ? [game.name.trim()] : [],
        rating: critic ?? user,
        criticRating: critic,
        userRating: user,
        releaseDate: isoDate(na.date),
        worldwideOnly,
      });
    }
  }
  return out;
}

// --- Planning against the shelf as it is ------------------------------------

/** The default cutoff: three stars of five. */
export const DEFAULT_MIN_RATING = 60;

/** Stars from 1 to 5 in half steps are 20 to 100 in steps of 10. */
export function isValidMinRating(value: unknown): value is number {
  return (
    typeof value === "number" &&
    Number.isInteger(value) &&
    value >= 20 &&
    value <= 100 &&
    value % 10 === 0
  );
}

export interface FillGame {
  igdbId: number;
  platform: Platform;
  title: string;
  rating: number | null;
}

export interface ShelfGameRef {
  id: number;
  title: string;
  platform: Platform;
  rating: number | null;
}

export interface FillOwnedMatch extends OwnedMatch {
  igdbId: number;
  platform: Platform;
  /** What `keepConsole` names to keep this one: `platform:igdbId`. */
  key: string;
}

export interface ShelfFillPlan {
  minRating: number;
  /**
   * Whether games IGDB has no rating for are added. Off, they're listed in
   * `unratedLeftOut` instead, so a good game IGDB never rated can still be
   * ticked in by hand.
   */
  includeUnrated: boolean;
  /** Discs to add. */
  add: FillGame[];
  /** How many of `add` have no rating at all; they're added regardless. */
  unrated: number;
  /** How many of `add` IGDB dates worldwide only: some may not be North American discs. */
  worldwideOnly: number;
  /** IGDB games on the shelf, untouched by you, that no longer meet the cutoff. */
  remove: ShelfGameRef[];
  /** Below the cutoff but kept: pasted, borrowed now or before, or with your activity. */
  keptDespiteCutoff: ShelfGameRef[];
  alreadyOnShelf: number;
  /** Owned on PC already: skipped unless named in `keepConsole`. */
  ownedOnPc: FillOwnedMatch[];
  /** Taken off the shelf before, so not brought back. */
  previouslyRemoved: FillGame[];
  /** Unrated, not on the shelf, and left out because `includeUnrated` is off; by title. */
  unratedLeftOut: Array<FillGame & { key: string }>;
  belowCutoff: number;
  needsReview: ShelfReviewEntry[];
  /**
   * Catalogue entries left out, counted by reason, largest first. Mostly for
   * reading the first real fetch: a WiiWare count of zero, or a huge "no North
   * American release", says the rules above need another look.
   */
  excluded: Array<{ reason: string; count: number }>;
  /** Hash of everything above, so Apply can tell the preview is still current. */
  fingerprint: string;
}

/**
 * A shelf game is protected from a refresh if anything about it is yours: it
 * was pasted, it's borrowed now or was once, you picked it from the unrated
 * list (shelf_kept, which is in AUTHORED_FILTER so backups carry it too), it
 * has a status, playtime or a snooze, or it carries anything a backup would
 * keep (AUTHORED_FILTER in lib/backup.ts: notes, ratings, progress, a finish
 * date, the shortlist, hidden, Never recommend, More/Less like this, a
 * difficulty override).
 * Sharing the backup's list means a field added there is protected here too.
 */
const PROTECTED_SQL = `(
  shelf_source = 'pasted' OR ownership = 'borrowed' OR was_borrowed = 1
  OR status != 'unplayed' OR playtime_minutes > 0 OR snoozed_until IS NOT NULL
  OR ${AUTHORED_FILTER}
)`;

type ShelfRow = Pick<
  GameRow,
  | "id"
  | "title"
  | "platform"
  | "igdb_id"
  | "shelf_source"
  | "igdb_critic_rating"
  | "igdb_user_rating"
> & { protected: 0 | 1 };

function fingerprint(plan: Omit<ShelfFillPlan, "fingerprint">): string {
  return createHash("sha256").update(JSON.stringify(plan)).digest("hex").slice(0, 16);
}

function countReasons(entries: ShelfReviewEntry[]): ShelfFillPlan["excluded"] {
  const counts = new Map<string, number>();
  for (const e of entries) counts.set(e.reason, (counts.get(e.reason) ?? 0) + 1);
  return [...counts]
    .map(([reason, count]) => ({ reason, count }))
    .sort((a, b) => b.count - a.count || a.reason.localeCompare(b.reason));
}

const keyOf = (platform: Platform, igdbId: number) => `${platform}:${igdbId}`;

/**
 * What filling the shelf from `catalogue` at `minRating` would do. Writes
 * nothing, and running it again after an Apply finds nothing to do.
 *
 * Only a game that's in the catalogue and now below the cutoff can be
 * removed. One missing from the catalogue, or now classified differently, is
 * left alone: missing metadata is not a reason to take a disc off the shelf.
 */
export function planShelfFill(
  catalogue: ClassifiedCatalogue,
  minRating: number,
  includeUnrated = true,
): ShelfFillPlan {
  if (!isValidMinRating(minRating)) {
    throw new ShelfError("minRating must be 20 to 100 in steps of 10 (1 to 5 stars)");
  }
  const db = getDb();
  const byIgdbId = db.prepare(
    `SELECT id, title, platform, igdb_id, shelf_source, igdb_critic_rating, igdb_user_rating,
            ${PROTECTED_SQL} AS protected
     FROM games WHERE store = 'shelf' AND igdb_id = ? AND platform = ? ORDER BY id LIMIT 1`,
  );
  // A title only claims a row with no IGDB identity of its own: a pasted
  // game (whose id, if any, came from a title search) or one never enriched.
  // Two IGDB entries that spell the same stay two games, so one entry's
  // rating can never remove the other.
  const byTitle = db.prepare(
    `SELECT id, title, platform, igdb_id, shelf_source, igdb_critic_rating, igdb_user_rating,
            ${PROTECTED_SQL} AS protected
     FROM games WHERE normalized_title = ? AND platform = ?
       AND (igdb_id IS NULL OR shelf_source = 'pasted')
     ORDER BY id LIMIT 1`,
  );
  const removedById = db.prepare(
    "SELECT 1 FROM shelf_removed WHERE igdb_id = ? AND platform = ? LIMIT 1",
  );
  const removedByTitle = db.prepare(
    `SELECT 1 FROM shelf_removed
     WHERE normalized_title = ? AND platform = ? AND igdb_id IS NULL LIMIT 1`,
  );

  const plan: Omit<ShelfFillPlan, "fingerprint"> = {
    minRating,
    includeUnrated,
    add: [],
    unrated: 0,
    worldwideOnly: 0,
    remove: [],
    keptDespiteCutoff: [],
    alreadyOnShelf: 0,
    ownedOnPc: [],
    previouslyRemoved: [],
    unratedLeftOut: [],
    belowCutoff: 0,
    needsReview: catalogue.review,
    excluded: countReasons(catalogue.rejected),
  };

  // A pasted row claimed by one entry isn't claimed again by another that
  // spells the same.
  const seenRows = new Set<number>();

  for (const c of catalogue.accepted) {
    // With the switch off, an unrated game is treated like one below the
    // cutoff: not added, and taken off on a refresh if Fill added it and you
    // haven't touched it.
    const below = c.rating == null ? !includeUnrated : c.rating < minRating;
    const unratedOut = c.rating == null && !includeUnrated;
    const titles = [c.title, ...c.altTitles].map(normalizeTitle).filter(Boolean);

    // On the shelf already: by IGDB id first, then by title on this console.
    let row = byIgdbId.get(c.igdbId, c.platform) as ShelfRow | undefined;
    if (!row) {
      for (const norm of titles) {
        row = byTitle.get(norm, c.platform) as ShelfRow | undefined;
        if (row) break;
      }
    }
    if (row) {
      if (seenRows.has(row.id)) continue;
      seenRows.add(row.id);
      // Only IGDB's own unprotected games go when they fall below the
      // cutoff. Anything else on the console stays exactly as it is.
      // Removal also needs the same IGDB id, not just the same title.
      if (below && row.shelf_source === "igdb" && row.igdb_id === c.igdbId) {
        const ref = { id: row.id, title: row.title, platform: row.platform, rating: c.rating };
        if (row.protected) plan.keptDespiteCutoff.push(ref);
        else plan.remove.push(ref);
      } else if (below) {
        plan.keptDespiteCutoff.push({
          id: row.id,
          title: row.title,
          platform: row.platform,
          rating: c.rating,
        });
      } else {
        plan.alreadyOnShelf++;
      }
      continue;
    }

    if (below && !unratedOut) {
      plan.belowCutoff++;
      continue;
    }
    const game: FillGame = {
      igdbId: c.igdbId,
      platform: c.platform,
      title: c.title,
      rating: c.rating,
    };
    if (
      removedById.get(c.igdbId, c.platform) ||
      titles.some((norm) => removedByTitle.get(norm, c.platform))
    ) {
      plan.previouslyRemoved.push(game);
      continue;
    }
    if (unratedOut) {
      plan.unratedLeftOut.push({ ...game, key: keyOf(c.platform, c.igdbId) });
      continue;
    }
    const owned = titles
      .map((norm) => findExistingGame({ normalizedTitle: norm }))
      .find((m) => m != null);
    if (owned) {
      plan.ownedOnPc.push({
        title: c.title,
        owned: owned.title,
        igdbId: c.igdbId,
        platform: c.platform,
        key: keyOf(c.platform, c.igdbId),
      });
      continue;
    }
    plan.add.push(game);
    if (c.rating == null) plan.unrated++;
    if (c.worldwideOnly) plan.worldwideOnly++;
  }

  plan.unratedLeftOut.sort((a, b) => a.title.localeCompare(b.title) || a.key.localeCompare(b.key));
  return { ...plan, fingerprint: fingerprint(plan) };
}

export interface ShelfFillResult {
  added: number;
  removed: number;
  /** Owned on PC, added because you asked; counted within `added`. */
  keptAlongsidePc: number;
  /** Unrated games you ticked in with the switch off; counted within `added`. */
  keptUnrated: number;
}

/** Thrown when Apply's fingerprint no longer matches; carries the plan to show instead. */
export class StaleShelfPlanError extends Error {
  constructor(readonly plan: ShelfFillPlan) {
    super("The shelf changed since the preview. Check the new preview and apply again.");
  }
}

/**
 * Write a plan. It's worked out again here rather than trusted from the
 * browser, and if it no longer matches the preview the caller saw, nothing is
 * written.
 */
export function applyShelfFill(
  catalogue: ClassifiedCatalogue,
  minRating: number,
  expectedFingerprint: string,
  keepConsole: string[] = [],
  includeUnrated = true,
): ShelfFillResult {
  const plan = planShelfFill(catalogue, minRating, includeUnrated);
  if (plan.fingerprint !== expectedFingerprint) throw new StaleShelfPlanError(plan);

  const candidates = new Map(catalogue.accepted.map((c) => [keyOf(c.platform, c.igdbId), c]));
  const keep = new Set(keepConsole);
  const kept = plan.ownedOnPc.filter((m) => keep.has(m.key));
  const keptUnrated = plan.unratedLeftOut.filter((g) => keep.has(g.key));
  const chosen = new Set(keptUnrated.map((g) => g.key));
  const toAdd = [...plan.add, ...kept, ...keptUnrated].map((g) =>
    candidates.get(keyOf(g.platform, g.igdbId))!,
  );

  const db = getDb();
  const now = new Date().toISOString();
  // Ratings and the release date come with the catalogue, so a new disc shows
  // its rating straight away; enrichment fills in genres, tags, cover and
  // length from the same IGDB entry (lookupIgdb, by id).
  const insert = db.prepare(`
    INSERT INTO games (title, normalized_title, store, platform, ownership, shelf_source,
                       igdb_id, igdb_critic_rating, igdb_user_rating, release_date, last_synced,
                       shelf_kept)
    VALUES (@title, @norm, 'shelf', @platform, 'borrowable', 'igdb',
            @igdbId, @critic, @user, @releaseDate, @now, @kept)
  `);
  const remove = db.prepare(
    `DELETE FROM games WHERE id = ? AND store = 'shelf' AND shelf_source = 'igdb' AND NOT ${PROTECTED_SQL}`,
  );
  // A removal for the cutoff isn't "the friend doesn't have it", so it isn't
  // remembered in shelf_removed: lowering the cutoff later brings it back.
  let removed = 0;
  db.transaction(() => {
    for (const c of toAdd) {
      const info = insert.run({
        title: c.title,
        norm: normalizeTitle(c.title),
        platform: c.platform,
        // An unrated game you ticked in is your choice, so a refresh with the
        // switch off must not take it back off. It stays an IGDB row with its
        // exact id: marking it pasted would make enrichment search by title
        // and let it claim another edition that spells the same.
        kept: chosen.has(keyOf(c.platform, c.igdbId)) ? 1 : 0,
        igdbId: c.igdbId,
        critic: c.criticRating,
        user: c.userRating,
        releaseDate: c.releaseDate,
        now,
      });
      // The catalogue entry is the game's own, so these are exact matches.
      const stamp = { source: "igdb", at: now, match: { by: "igdb_id", name: c.title } } as const;
      const id = Number(info.lastInsertRowid);
      if (c.criticRating != null) recordValue(id, "igdb_critic", stamp);
      if (c.userRating != null) recordValue(id, "igdb_user", stamp);
      if (c.releaseDate != null) recordValue(id, "release_date", stamp);
    }
    for (const g of plan.remove) {
      const changes = remove.run(g.id).changes;
      if (changes) forgetSources(g.id);
      removed += changes;
    }
  })();
  return {
    added: toAdd.length,
    removed,
    keptAlongsidePc: kept.length,
    keptUnrated: keptUnrated.length,
  };
}

// --- The fetched catalogue, held between preview and apply -------------------

/**
 * The last catalogue fetched, so moving the rating cutoff or pressing Apply
 * doesn't fetch a few thousand games from IGDB again. One at a time, in
 * memory: a restart only means fetching again.
 */
let held: { id: string; catalogue: ClassifiedCatalogue; fetchedAt: string } | null = null;

export function holdCatalogue(catalogue: ClassifiedCatalogue): { id: string; fetchedAt: string } {
  held = { id: randomBytes(8).toString("hex"), catalogue, fetchedAt: new Date().toISOString() };
  return { id: held.id, fetchedAt: held.fetchedAt };
}

export function heldCatalogue(id: unknown): ClassifiedCatalogue {
  if (!held || typeof id !== "string" || held.id !== id) {
    throw new ShelfError("That IGDB fetch has expired. Fetch the catalogue again.", 409);
  }
  return held.catalogue;
}

/** For tests. */
export function forgetHeldCatalogue(): void {
  held = null;
}
