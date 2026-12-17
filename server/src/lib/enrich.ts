import { getDb, type GameRow } from "../db.js";
import { deriveDifficulty } from "./difficulty.js";
import { lookupIgdb, igdbConfigured, type IgdbGameData } from "../sources/igdb.js";
import { lookupRawg, type RawgGameData } from "../sources/rawg.js";
import { lookupHltb } from "../sources/hltb.js";
import {
  fetchReviewSummary,
  fetchStoreDetails,
  steamCoverUrl,
  type SteamStoreDetails,
} from "../sources/steam.js";
import { getSetting } from "./settings.js";
import type { SourceMatch } from "./match.js";
import { recordList, recordValue, type Source, type Stamp } from "./provenance.js";
import { playModes } from "./playModes.js";

/**
 * In-process background enrichment queue. Walks all games with
 * enrich_status='pending' and fills in game data, rate-limited per API.
 * Progress is queryable so the UI can poll it. Results persist per game, so an
 * interrupted run resumes where it left off.
 *
 * Where each piece comes from:
 *   - IGDB (primary): critic and user ratings, genres, tags, release date, and
 *     the game's Steam appid — which is how an Epic or pasted game gets linked
 *     to Steam at all.
 *   - Steam store + reviews (keyless): Metacritic score, Steam's genres and
 *     play modes, and the review %, for every game with a Steam appid —
 *     whether it was synced from Steam or linked through IGDB.
 *   - RAWG (backup, likely to be deprecated — see sources/rawg.ts): only asked
 *     when IGDB isn't set up, errored, or had no match.
 *   - HowLongToBeat (keyless, unofficial): lengths.
 */

/**
 * What a run does: "full" asks every source about pending games; "lengths"
 * asks only HowLongToBeat, about games still missing a length, and leaves
 * enrichment status alone.
 */
export type RunKind = "full" | "lengths";

export interface EnrichProgress {
  running: boolean;
  kind: RunKind;
  /** Set by a cancel: the games in flight finish, and no new one is started. */
  cancelling: boolean;
  /** Lengths runs only: how many games got a length this run. */
  lengthsFound: number;
  total: number;
  done: number;
  failed: number;
  current: string | null;
  lastError: string | null;
  /** True after several consecutive HLTB errors — the scraper is likely broken or blocked. */
  hltbUnavailable: boolean;
  /**
   * The last HLTB error, so the UI can say *why* lengths are being skipped. A
   * rate limit, a site change and an outage all used to read "unreachable".
   */
  hltbError: string | null;
  /** True after several consecutive IGDB errors — bad credentials, a rate limit, or an outage. */
  igdbUnavailable: boolean;
  /** True after several consecutive RAWG errors — an expired key, a rate limit, or an outage. */
  rawgUnavailable: boolean;
  /** Seconds left, from the rate actually achieved so far. Null until a game finishes. */
  etaSeconds: number | null;
}

export interface LastRun {
  finishedAt: string;
  total: number;
  done: number;
  failed: number;
  /** Missing on runs recorded before these fields existed; read as "full" and false. */
  kind?: RunKind;
  cancelled?: boolean;
  lengthsFound?: number;
}

/** A run that was recorded as started but never finished — the process died mid-run. */
export interface InterruptedRun {
  startedAt: string;
  total: number;
}

const HLTB_UNAVAILABLE_AFTER = 3;
let hltbConsecutiveErrors = 0;

/**
 * Same circuit breaker for RAWG, and the same threshold. The failure that
 * matters is systemic rather than per-game — an expired key, a spent daily
 * quota, an outage — and all three answer identically for every title in the
 * library. Three in a row is enough to stop spending a second each on the
 * remaining fifteen hundred.
 */
const RAWG_UNAVAILABLE_AFTER = 3;
let rawgConsecutiveErrors = 0;

/** And for IGDB, for the same reasons. */
const IGDB_UNAVAILABLE_AFTER = 3;
let igdbConsecutiveErrors = 0;

/** Games enriched at once. Each one makes a handful of calls to different
 *  hosts, so the work is almost entirely waiting on the network. */
const CONCURRENCY = 3;

const RUNNING_KEY = "enrich:running";
const LAST_RUN_KEY = "enrich:last_run";

const progress = {
  running: false,
  kind: "full" as RunKind,
  cancelling: false,
  lengthsFound: 0,
  total: 0,
  done: 0,
  failed: 0,
  current: null as string | null,
  lastError: null as string | null,
  hltbUnavailable: false,
  hltbError: null as string | null,
  igdbUnavailable: false,
  rawgUnavailable: false,
};

let startedAtMs: number | null = null;

/**
 * Games a single refresh (refreshGame) is asking about right now. A run won't
 * start while any are, and a game can't be refreshed twice at once: both
 * would write the same rows, and the slower answer would win.
 */
const refreshing = new Set<number>();

export function getEnrichProgress(): EnrichProgress {
  const completed = progress.done + progress.failed;
  let etaSeconds: number | null = null;
  // Measured rather than assumed: concurrency, a dead HLTB and a slow network
  // all move the real rate around a lot.
  if (progress.running && completed > 0 && startedAtMs != null) {
    const perGame = (Date.now() - startedAtMs) / completed;
    etaSeconds = Math.max(0, Math.round((perGame * (progress.total - completed)) / 1000));
  }
  return { ...progress, etaSeconds };
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Minimum gap between calls to a single host. Each source gets its own lane, so
 * enriching several games at once never stacks requests onto one API — which is
 * what the old global sleep really protected against, at the cost of
 * serialising everything including calls to different hosts.
 */
class RateLimiter {
  private nextSlot = 0;
  constructor(private readonly intervalMs: number) {}

  async take(): Promise<void> {
    const now = Date.now();
    const slot = Math.max(now, this.nextSlot);
    this.nextSlot = slot + this.intervalMs;
    if (slot > now) await sleep(slot - now);
  }

  reset(): void {
    this.nextSlot = 0;
  }
}

// RAWG's free tier tolerates roughly one request a second. HLTB allows about
// 60 searches a minute and revokes the token on the 61st (see sources/hltb.ts),
// so it gets 40 a minute — one every 1.5 seconds, the same pace as Steam's
// store lane, so it doesn't slow a run of Steam games. IGDB allows four a second and a lookup can take two
// queries (by Steam appid, then by title), hence half a second per lookup.
// Steam's store details are held to ~200 per five minutes; its review summary
// is more generous.
const limiters = {
  igdb: new RateLimiter(500),
  rawg: new RateLimiter(1000),
  hltb: new RateLimiter(1500),
  steamStore: new RateLimiter(1500),
  steam: new RateLimiter(400),
};

function readMeta(key: string): string | null {
  const row = getDb().prepare("SELECT value FROM sync_meta WHERE key = ?").get(key) as
    { value: string } | undefined;
  return row?.value ?? null;
}

function writeMeta(key: string, value: string): void {
  getDb()
    .prepare(
      "INSERT INTO sync_meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
    )
    .run(key, value);
}

/** The outcome of the last completed run, for when nothing is currently going. */
export function getLastRun(): LastRun | null {
  const raw = readMeta(LAST_RUN_KEY);
  return raw ? (JSON.parse(raw) as LastRun) : null;
}

/**
 * Enrichment lives in-process, so a restart mid-run leaves the queue stopped
 * with no trace. The start marker is written to the database and only cleared
 * when the queue drains, so finding one at rest means the last run died.
 */
export function getInterruptedRun(): InterruptedRun | null {
  if (progress.running) return null;
  const raw = readMeta(RUNNING_KEY);
  return raw ? (JSON.parse(raw) as InterruptedRun) : null;
}

/** Queue order for a run: shelf games after everything you own, otherwise as stored. */
const SHELF_LAST = "ORDER BY (ownership = 'borrowable'), id";

export function startEnrichment(): { started: boolean; busy?: boolean } {
  if (progress.running) return { started: false };
  if (refreshing.size) return { started: false, busy: true };
  const pending = getDb()
    // Your own games first: a pasted shelf can be hundreds of discs, and a
    // stopped run should have spent its time on games you can play tonight.
    .prepare(`SELECT * FROM games WHERE enrich_status = 'pending' ${SHELF_LAST}`)
    .all() as GameRow[];
  if (!pending.length) return { started: false };
  startRun("full", pending, enrichOne, markFailed);
  return { started: true };
}

/** The games a lengths-only run asks about; see startLengthsRetry. */
export const MISSING_LENGTH_WHERE =
  "hltb_main IS NULL AND hidden = 0 AND status NOT IN ('finished', 'abandoned')";

/**
 * Ask HowLongToBeat again about games with no length, without re-running
 * everything else. HLTB is the flakiest source, and its breaker trips for a
 * whole run; until now the only way to fill the gaps afterwards was a full
 * refresh, re-asking IGDB, RAWG and Steam about games they'd already answered.
 *
 * Only games a length is used for: hidden, finished and abandoned games are
 * never recommended, and a 1,500-game library shouldn't spend half an hour of
 * HLTB's rate limit on them.
 */
export function startLengthsRetry(): { started: boolean; total: number; busy?: boolean } {
  if (progress.running) return { started: false, total: 0 };
  if (refreshing.size) return { started: false, total: 0, busy: true };
  const missing = getDb()
    .prepare(`SELECT * FROM games WHERE ${MISSING_LENGTH_WHERE} ${SHELF_LAST}`)
    .all() as GameRow[];
  if (!missing.length) return { started: false, total: 0 };
  // An HLTB error here says nothing about the game's other data, so it must
  // not mark the row failed the way a full run's error does.
  startRun("lengths", missing, lengthsOne, () => {});
  return { started: true, total: missing.length };
}

/**
 * Stop the current run between games. The ones already in flight finish —
 * cutting a game off mid-write would leave half its sources applied — and the
 * rest keep whatever status they had, so the next run picks them up.
 */
export function cancelEnrichment(): { cancelling: boolean } {
  if (!progress.running) return { cancelling: false };
  progress.cancelling = true;
  return { cancelling: true };
}

function markFailed(game: GameRow, err: unknown): void {
  getDb()
    .prepare("UPDATE games SET enrich_status = 'failed', enrich_error = ? WHERE id = ?")
    .run(String(err), game.id);
}

function startRun(
  kind: RunKind,
  games: GameRow[],
  work: (game: GameRow) => Promise<unknown>,
  onError: (game: GameRow, err: unknown) => void,
): void {
  progress.running = true;
  progress.kind = kind;
  progress.cancelling = false;
  progress.lengthsFound = 0;
  progress.total = games.length;
  progress.done = 0;
  progress.failed = 0;
  progress.lastError = null;
  progress.hltbUnavailable = false;
  progress.hltbError = null;
  progress.igdbUnavailable = false;
  progress.rawgUnavailable = false;
  hltbConsecutiveErrors = 0;
  igdbConsecutiveErrors = 0;
  rawgConsecutiveErrors = 0;
  startedAtMs = Date.now();
  // A fresh run shouldn't inherit the tail of the last one's pacing.
  for (const limiter of Object.values(limiters)) limiter.reset();

  const startedAt = new Date().toISOString();
  writeMeta(RUNNING_KEY, JSON.stringify({ startedAt, total: games.length }));

  const queue = [...games];
  const workers = Array.from({ length: CONCURRENCY }, () => worker(queue, work, onError));
  void Promise.all(workers).finally(() => {
    const lastRun: LastRun = {
      finishedAt: new Date().toISOString(),
      total: progress.total,
      done: progress.done,
      failed: progress.failed,
      kind: progress.kind,
      cancelled: progress.cancelling,
      lengthsFound: progress.lengthsFound,
    };
    progress.running = false;
    progress.cancelling = false;
    progress.current = null;
    getDb().prepare("DELETE FROM sync_meta WHERE key = ?").run(RUNNING_KEY);
    writeMeta(LAST_RUN_KEY, JSON.stringify(lastRun));
  });
}

async function worker(
  queue: GameRow[],
  work: (game: GameRow) => Promise<unknown>,
  onError: (game: GameRow, err: unknown) => void,
) {
  for (;;) {
    // Checked before taking a game, never mid-game: see cancelEnrichment.
    if (progress.cancelling) return;
    const game = queue.shift();
    if (!game) return;
    // With several games in flight this is whichever started most recently.
    progress.current = game.title;
    try {
      await work(game);
      progress.done++;
    } catch (err) {
      progress.failed++;
      progress.lastError = `${game.title}: ${err instanceof Error ? err.message : String(err)}`;
      onError(game, err);
    }
  }
}

/**
 * Outcome of asking a keyed source about one game. Three answers, and only two
 * of them mean we're finished with it: data, or a confident "never heard of
 * it" (null) — neither improves on a retry. An error (bad key, spent quota,
 * outage) says nothing about the game at all. Flattening an error to "no
 * match" and marking the row 'done' is how a bad key used to silently walk the
 * whole library, write nothing, and report a clean run.
 */
type Lookup<T> = { ok: true; data: T | null } | { ok: false; error?: string };

/** One source's error while refreshing a single game, for the detail view to show. */
export interface SourceFailure {
  source: Source;
  message: string;
}

/** What a single game's refresh heard back (see refreshGame). */
export interface EnrichOutcome {
  /** Every keyed source that was needed gave a real answer; see `finished` in enrichOne. */
  finished: boolean;
  /** Sources whose data was stored this time. */
  answered: Source[];
  failed: SourceFailure[];
}

const message = (err: unknown) => (err instanceof Error ? err.message : String(err));

async function askIgdb(game: GameRow): Promise<Lookup<IgdbGameData>> {
  // The breaker is open: skip the call, but the game is still unfinished.
  if (progress.igdbUnavailable) return { ok: false };
  await limiters.igdb.take();
  // The breaker may have opened while this game waited for its slot.
  if (progress.igdbUnavailable) return { ok: false };
  try {
    const appid = game.steam_appid ?? game.steam_link_appid;
    // A console game is looked up on its own console, never as whichever PC
    // entry shares its title. Its stored IGDB id is only trusted when the
    // shelf was filled from IGDB: a pasted game's came from a title search,
    // possibly one made before searches kept to the console, so it's searched
    // again and the better answer replaces it.
    const igdbId = game.shelf_source === "igdb" ? game.igdb_id : null;
    const data =
      game.platform === "pc"
        ? await lookupIgdb(game.title, appid)
        : await lookupIgdb(game.title, appid, { platform: game.platform, igdbId });
    igdbConsecutiveErrors = 0;
    return { ok: true, data };
  } catch (err) {
    igdbConsecutiveErrors++;
    if (igdbConsecutiveErrors >= IGDB_UNAVAILABLE_AFTER) progress.igdbUnavailable = true;
    progress.lastError = `${game.title}: ${message(err)}`;
    return { ok: false, error: message(err) };
  }
}

async function askRawg(game: GameRow): Promise<Lookup<RawgGameData>> {
  if (progress.rawgUnavailable) return { ok: false };
  await limiters.rawg.take();
  if (progress.rawgUnavailable) return { ok: false };
  try {
    const data = await lookupRawg(game.title);
    rawgConsecutiveErrors = 0;
    return { ok: true, data };
  } catch (err) {
    rawgConsecutiveErrors++;
    if (rawgConsecutiveErrors >= RAWG_UNAVAILABLE_AFTER) progress.rawgUnavailable = true;
    progress.lastError = `${game.title}: ${message(err)}`;
    return { ok: false, error: message(err) };
  }
}

/** Case-insensitive union, first spelling wins. */
function union(...lists: string[][]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const v of lists.flat()) {
    const k = v.toLowerCase();
    if (!v || seen.has(k)) continue;
    seen.add(k);
    out.push(v);
  }
  return out;
}

const MAX_TAGS = 30;

/**
 * The HLTB half of a game, on its own. Throws when HLTB errored or its breaker
 * is open, so the run counts the game as failed rather than as checked; a clean
 * "no match" returns normally. Lengths are COALESCEd like a full run's.
 */
async function lengthsOne(game: GameRow): Promise<void> {
  if (!progress.hltbUnavailable) await limiters.hltb.take();
  if (progress.hltbUnavailable) throw new Error("HowLongToBeat is unavailable");
  let hltb;
  try {
    hltb = await lookupHltb(game.title);
    hltbConsecutiveErrors = 0;
  } catch (err) {
    progress.hltbError = err instanceof Error ? err.message : String(err);
    hltbConsecutiveErrors++;
    if (hltbConsecutiveErrors >= HLTB_UNAVAILABLE_AFTER) progress.hltbUnavailable = true;
    throw err;
  }
  if (hltb?.main == null) return;
  const db = getDb();
  db.transaction(() => {
    db.prepare(
      `UPDATE games SET
        hltb_main = COALESCE(@main, hltb_main),
        hltb_extra = COALESCE(@extra, hltb_extra),
        hltb_completionist = COALESCE(@completionist, hltb_completionist)
      WHERE id = @id`,
    ).run({ id: game.id, main: hltb.main, extra: hltb.extra, completionist: hltb.completionist });
    creditLengths(game.id, hltb, new Date().toISOString());
  })();
  progress.lengthsFound++;
}

/**
 * Credit HowLongToBeat with each length it sent. The three are COALESCEd one
 * by one, so a length it left out keeps its old value and its old date.
 * Returns whether it sent any.
 */
function creditLengths(
  gameId: number,
  hltb: NonNullable<Awaited<ReturnType<typeof lookupHltb>>>,
  at: string,
): boolean {
  const stamp: Stamp = { source: "hltb", at, match: hltb.match };
  const sent = (
    [
      ["hltb_main", hltb.main],
      ["hltb_extra", hltb.extra],
      ["hltb_completionist", hltb.completionist],
    ] as const
  ).filter(([, hours]) => hours != null);
  for (const [field] of sent) recordValue(gameId, field, stamp);
  return sent.length > 0;
}

async function enrichOne(game: GameRow): Promise<EnrichOutcome> {
  const db = getDb();
  const failed: SourceFailure[] = [];

  // --- Ratings, genres and tags: IGDB first, RAWG as the backup. -----------
  const hasIgdb = igdbConfigured();
  const hasRawg = !!getSetting("rawg_api_key");

  const igdb: Lookup<IgdbGameData> = hasIgdb ? await askIgdb(game) : { ok: false };
  // RAWG is only worth a call when IGDB couldn't help: not set up, erroring,
  // or no match for this title.
  const rawgNeeded = hasRawg && !(igdb.ok && igdb.data);
  const rawg: Lookup<RawgGameData> = rawgNeeded ? await askRawg(game) : { ok: false };
  const igdbData = igdb.ok ? igdb.data : null;
  const rawgData = rawg.ok ? rawg.data : null;

  // --- Steam: for every game with an appid, owned there or linked by IGDB. --
  // A linked appid is only recorded for games not synced from Steam; see the
  // steam_link_appid column in db.ts for why the two are kept apart.
  //
  // Not for a console game: IGDB links a title to Steam whatever the platform,
  // and the Wii Resident Evil 4 would pick up the PC version's reviews.
  const pc = game.platform === "pc";
  const linkedAppid = pc && game.steam_appid == null ? (igdbData?.steamAppid ?? null) : null;
  const appid = pc ? (game.steam_appid ?? linkedAppid ?? game.steam_link_appid) : null;

  // HLTB is unofficial and flaky — missing lengths are acceptable, but flag
  // a run of consecutive errors so the UI can say lengths are being skipped.
  let hltb: Awaited<ReturnType<typeof lookupHltb>> = null;
  if (!progress.hltbUnavailable) await limiters.hltb.take();
  // Checked again after the wait: the breaker may have opened in the meantime.
  if (!progress.hltbUnavailable) {
    try {
      hltb = await lookupHltb(game.title);
      hltbConsecutiveErrors = 0;
    } catch (err) {
      progress.hltbError = message(err);
      failed.push({ source: "hltb", message: message(err) });
      hltbConsecutiveErrors++;
      if (hltbConsecutiveErrors >= HLTB_UNAVAILABLE_AFTER) progress.hltbUnavailable = true;
    }
  } else {
    failed.push({ source: "hltb", message: "skipped: HowLongToBeat is unavailable this run" });
  }

  let store: SteamStoreDetails | null = null;
  /** Steam errored, as opposed to having no store page for the app. */
  let storeFailed = false;
  let review = { reviewPct: null as number | null, reviewCount: null as number | null };
  if (appid != null) {
    await limiters.steamStore.take();
    store = await fetchStoreDetails(appid).catch((err: unknown) => {
      failed.push({ source: "steam", message: message(err) });
      storeFailed = true;
      return null;
    });
    await limiters.steam.take();
    review = await fetchReviewSummary(appid).catch((err: unknown) => {
      failed.push({ source: "steam", message: message(err) });
      return review;
    });
  }
  if (!igdb.ok && hasIgdb) {
    failed.push({ source: "igdb", message: igdb.error ?? "skipped: IGDB is unavailable this run" });
  }
  if (!rawg.ok && rawgNeeded) {
    failed.push({ source: "rawg", message: rawg.error ?? "skipped: RAWG is unavailable this run" });
  }

  // A game is finished only when every keyed source that was needed for it
  // gave a real answer:
  //   - IGDB, when it's set up. An IGDB error leaves the game pending even if
  //     RAWG filled the gap, so the next run fetches the better data once IGDB
  //     is back.
  //   - RAWG, whenever it was needed — it's the only source, or IGDB had no
  //     match. A RAWG error (or its breaker being open) after IGDB's "no
  //     match" must not count as done: RAWG may well know the game, and 'done'
  //     would mean never asking it again. If RAWG stays down, those games
  //     just stay pending; removing the RAWG key lets them finish.
  //   - Neither set up: pending, so adding credentials later backfills it —
  //     'done' would strand it, since only failures requeue.
  // Steam and HLTB deliberately don't gate this — both are keyless
  // best-effort extras, and holding every game pending on a flaky scraper
  // would mean a library that never finishes enriching.
  const finished = (hasIgdb || hasRawg) && (!hasIgdb || igdb.ok) && (!rawgNeeded || rawg.ok);

  // Every source's genres and tags together: IGDB's are the most detailed,
  // Steam's are the broad ones RAWG used to give, RAWG fills in when it was
  // asked. What's already stored is kept as well when this run turned up
  // nothing, or didn't hear from its main source — so a refresh during an IGDB
  // outage can't trade a game's detailed tags for Steam's few broad ones. A
  // Steam error keeps them too, though it doesn't hold the game pending: Steam
  // is where most "Online Co-op" and "Shared/Split Screen" tags come from, and
  // a rate limit mustn't take a game out of the co-op filters.
  const keeps = (fresh: string[]) => !finished || storeFailed || !fresh.length;
  const merged = (fresh: string[], stored: string[]) => union(fresh, keeps(fresh) ? stored : []);
  const freshGenres = union(igdbData?.genres ?? [], store?.genres ?? [], rawgData?.genres ?? []);
  const freshTags = union(igdbData?.tags ?? [], store?.tags ?? [], rawgData?.tags ?? []);

  const now = new Date().toISOString();
  // Steam's entry is exact when you own the game there; otherwise IGDB linked
  // it, and it's only as sure as IGDB's own match.
  const steamMatch: SourceMatch = {
    by: game.steam_appid != null ? "steam_appid" : "igdb_link",
  };
  const stamps: Record<"igdb" | "steam" | "rawg", Stamp> = {
    igdb: { source: "igdb", at: now, match: igdbData?.match },
    steam: { source: "steam", at: now, match: steamMatch },
    rawg: { source: "rawg", at: now, match: rawgData?.match },
  };
  const metacriticFrom = store?.metacritic != null ? "steam" : "rawg";
  const releaseFrom =
    igdbData?.releaseDate != null ? "igdb" : rawgData?.releaseDate != null ? "rawg" : "steam";
  const steamCover = appid != null ? steamCoverUrl(appid) : null;
  const coverFrom = steamCover ? "steam" : rawgData?.coverUrl ? "rawg" : "igdb";
  const answered = new Set<Source>();
  const credit = (field: Parameters<typeof recordValue>[1], from: keyof typeof stamps) => {
    recordValue(game.id, field, stamps[from]);
    answered.add(from);
  };

  // Every source field is COALESCEd over its current value: a source that is
  // down or has no entry for this game must not wipe data an earlier run got.
  // The sources are recorded in the same transaction, so the two never disagree.
  db.transaction(() => {
    // The stored lists are read here, not from the row the queue started
    // with: another write may have landed while the sources were asked, and
    // merging into a stale copy would quietly undo it.
    const before = db
      .prepare(
        "SELECT cover_url, genres, tags, genres_override, tags_override FROM games WHERE id = ?",
      )
      .get(game.id) as
      | Pick<GameRow, "cover_url" | "genres" | "tags" | "genres_override" | "tags_override">
      | undefined;
    if (!before) return; // Removed from the shelf while it was being asked about.
    const storedGenres = JSON.parse(before.genres) as string[];
    const storedTags = JSON.parse(before.tags) as string[];
    const genres = merged(freshGenres, storedGenres);
    const tags = merged(freshTags, storedTags).slice(0, MAX_TAGS);
    // From what the game says once your corrections are in place: the
    // fetched lists underneath them don't describe it (lib/overrides.ts).
    const difficulty = deriveDifficulty(
      before.genres_override != null ? (JSON.parse(before.genres_override) as string[]) : genres,
      before.tags_override != null ? (JSON.parse(before.tags_override) as string[]) : tags,
    );
    db.prepare(
      `UPDATE games SET
      igdb_id = COALESCE(@igdbId, igdb_id),
      igdb_critic_rating = COALESCE(@igdbCritic, igdb_critic_rating),
      igdb_user_rating = COALESCE(@igdbUser, igdb_user_rating),
      steam_link_appid = COALESCE(@linkedAppid, steam_link_appid),
      rawg_id = COALESCE(@rawgId, rawg_id),
      metacritic = COALESCE(@metacritic, metacritic),
      rawg_rating = COALESCE(@rawgRating, rawg_rating),
      genres = @genres, tags = @tags,
      release_date = COALESCE(@releaseDate, release_date),
      cover_url = COALESCE(cover_url, @coverUrl),
      hltb_main = COALESCE(@main, hltb_main),
      hltb_extra = COALESCE(@extra, hltb_extra),
      hltb_completionist = COALESCE(@completionist, hltb_completionist),
      steam_review_pct = COALESCE(@reviewPct, steam_review_pct),
      steam_review_count = COALESCE(@reviewCount, steam_review_count),
      difficulty = @difficulty,
      enrich_status = @status, enrich_error = NULL
    WHERE id = @id`,
    ).run({
      status: finished ? "done" : "pending",
      id: game.id,
      igdbId: igdbData?.igdbId ?? null,
      igdbCritic: igdbData?.criticRating ?? null,
      igdbUser: igdbData?.userRating ?? null,
      linkedAppid,
      rawgId: rawgData?.rawgId ?? null,
      // Steam's figure is Metacritic's own, straight off the store page.
      metacritic: store?.metacritic ?? rawgData?.metacritic ?? null,
      rawgRating: rawgData?.rating ?? null,
      genres: JSON.stringify(genres),
      tags: JSON.stringify(tags),
      releaseDate: igdbData?.releaseDate ?? rawgData?.releaseDate ?? store?.releaseDate ?? null,
      // Steam's header art is landscape like the rest of the grid, so it wins
      // over IGDB's portrait box art. Only fills a gap: covers are never replaced.
      coverUrl: steamCover ?? rawgData?.coverUrl ?? igdbData?.coverUrl ?? null,
      main: hltb?.main ?? null,
      extra: hltb?.extra ?? null,
      completionist: hltb?.completionist ?? null,
      reviewPct: review.reviewPct,
      reviewCount: review.reviewCount,
      difficulty,
    });

    // Only a source that answered with a value moves its date: one that failed
    // or knew nothing left the stored value, and its old source, in place.
    if (igdbData?.criticRating != null) credit("igdb_critic", "igdb");
    if (igdbData?.userRating != null) credit("igdb_user", "igdb");
    if (store?.metacritic != null || rawgData?.metacritic != null)
      credit("metacritic", metacriticFrom);
    if (review.reviewPct != null) credit("steam_reviews", "steam");
    if (rawgData?.rating != null) credit("rawg_rating", "rawg");
    if ((igdbData?.releaseDate ?? rawgData?.releaseDate ?? store?.releaseDate) != null) {
      credit("release_date", releaseFrom);
    }
    // Covers are never replaced, so this only counts when it filled a gap.
    if (before.cover_url == null && (steamCover ?? rawgData?.coverUrl ?? igdbData?.coverUrl)) {
      credit("cover", coverFrom);
    }
    if (hltb && creditLengths(game.id, hltb, now)) answered.add("hltb");
    const offered = (pick: (d: { genres: string[]; tags: string[] }) => string[]) =>
      (
        [
          [stamps.igdb, igdbData],
          [stamps.steam, store],
          [stamps.rawg, rawgData],
        ] as const
      )
        .filter(([, d]) => d != null)
        .map(([stamp, d]) => [stamp, pick(d!)] as [Stamp, string[]]);
    recordList(
      game.id,
      "genres",
      genres,
      offered((d) => d.genres),
      {
        replaced: !keeps(freshGenres),
        stored: storedGenres,
      },
    );
    recordList(
      game.id,
      "tags",
      tags,
      offered((d) => d.tags),
      {
        replaced: !keeps(freshTags),
        stored: storedTags,
      },
    );
    recordList(
      game.id,
      "play_modes",
      playModes([...tags, ...genres]),
      offered((d) => playModes([...d.tags, ...d.genres])),
      {
        replaced: !keeps(freshGenres) && !keeps(freshTags),
        stored: playModes([...storedTags, ...storedGenres]),
      },
    );
    for (const [stamp, values] of offered((d) => [...d.genres, ...d.tags])) {
      if (values.length) answered.add(stamp.source);
    }
  })();
  return { finished, answered: [...answered], failed };
}

/**
 * Re-run enrichment for one game, now, and say what each source did. Refused
 * while a run is going: the run owns the breakers and the progress counters,
 * and would be asking the same sources anyway.
 *
 * The breakers start closed, as at the start of a run: someone pressing
 * Refresh on one game wants the sources asked again, not the last run's
 * verdict on them.
 */
export async function refreshGame(id: number): Promise<EnrichOutcome | null> {
  if (progress.running || refreshing.has(id)) throw new EnrichBusyError();
  const game = getDb().prepare("SELECT * FROM games WHERE id = ?").get(id) as GameRow | undefined;
  if (!game) return null;
  progress.hltbUnavailable = false;
  progress.igdbUnavailable = false;
  progress.rawgUnavailable = false;
  hltbConsecutiveErrors = 0;
  igdbConsecutiveErrors = 0;
  rawgConsecutiveErrors = 0;
  refreshing.add(id);
  try {
    return await enrichOne(game);
  } finally {
    refreshing.delete(id);
  }
}

/** Whether a single-game refresh is waiting on its sources; runs can't start until it's done. */
export function refreshInFlight(): boolean {
  return refreshing.size > 0;
}

export class EnrichBusyError extends Error {
  constructor() {
    super("This game is already being refreshed, or a run is going. Try again when it's done.");
  }
}

/** Mark failed games as pending again so the next run retries them. */
export function retryFailed(): number {
  const info = getDb()
    .prepare(
      "UPDATE games SET enrich_status = 'pending', enrich_error = NULL WHERE enrich_status = 'failed'",
    )
    .run();
  return info.changes;
}

/**
 * Requeue every already-processed game. Ratings, review counts and lengths are
 * otherwise frozen at whatever the first run happened to fetch, so this is the
 * way to pick up new data — or to fill in ratings after adding IGDB credentials.
 */
export function refreshAll(): number {
  const info = getDb()
    .prepare(
      "UPDATE games SET enrich_status = 'pending', enrich_error = NULL WHERE enrich_status <> 'pending'",
    )
    .run();
  return info.changes;
}
