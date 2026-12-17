import { Router } from "express";
import { activitySummary } from "../lib/activity.js";
import { getDb } from "../db.js";
import { fetchOwnedGames, fetchRecentlyPlayed } from "../sources/steam.js";
import { fetchEpicGames, parseManualTitles } from "../sources/epic.js";
import {
  upsertSteamGames,
  upsertEpicGames,
  upsertImportedGames,
  type ImportStore,
} from "../lib/library.js";
import { parseImportText } from "../lib/import.js";
import {
  startEnrichment,
  getEnrichProgress,
  getLastRun,
  getInterruptedRun,
  retryFailed,
  refreshAll,
  cancelEnrichment,
  startLengthsRetry,
  MISSING_LENGTH_WHERE,
  refreshInFlight,
} from "../lib/enrich.js";
import { env } from "../env.js";
import { getSetting } from "../lib/settings.js";
import { igdbConfigured } from "../sources/igdb.js";

export const syncRouter = Router();

/**
 * Steam syncs run one at a time, from fetch to write. Each reads lifetime
 * counters and then awaits a second request before saving them, so two
 * overlapping syncs (a double click, two tabs) could save an older snapshot
 * after a newer one. Activity history measures each counter from the last
 * one saved (lib/activity.ts), and 130 → 100 → 130 would count the same half
 * hour twice. A sync that arrives while one is running waits its turn, then
 * fetches afresh.
 */
let steamQueue: Promise<unknown> = Promise.resolve();

async function syncSteam() {
  const games = await fetchOwnedGames();
  // Private play history or a timeout should never block an ownership sync.
  const recent = await fetchRecentlyPlayed().catch(() => []);
  return { source: "steam", fetched: games.length, ...upsertSteamGames(games, new Set(recent)) };
}

syncRouter.post("/sync/steam", async (_req, res) => {
  const run = steamQueue.then(syncSteam);
  // A failed sync mustn't stop the next one from running.
  steamQueue = run.catch(() => undefined);
  try {
    res.json(await run);
  } catch (err) {
    res.status(502).json({ error: err instanceof Error ? err.message : String(err) });
  }
});

syncRouter.post("/sync/epic", async (_req, res) => {
  try {
    const games = await fetchEpicGames();
    const result = upsertEpicGames(games);
    // Epic carries no playtime, so there is nothing to infer a status from.
    res.json({ source: "epic", fetched: games.length, ...result, promoted: 0 });
  } catch (err) {
    res.status(502).json({ error: err instanceof Error ? err.message : String(err) });
  }
});

/** Fallback for Epic: paste a list of titles, one per line. */
syncRouter.post("/sync/epic/manual", (req, res) => {
  const text = (req.body as { titles?: string }).titles;
  if (!text || typeof text !== "string") {
    return res
      .status(400)
      .json({ error: "body must be { titles: string } with one title per line" });
  }
  const titles = parseManualTitles(text);
  const result = upsertEpicGames(titles.map((t) => ({ appName: "", title: t })));
  res.json({ source: "epic-manual", fetched: titles.length, ...result, promoted: 0 });
});

const IMPORT_STORES: ImportStore[] = ["gog", "itch", "other"];

/** Generic import for stores without an API: paste titles or CSV. */
syncRouter.post("/sync/import", (req, res) => {
  const body = req.body as { store?: string; text?: string };
  if (!body.store || !IMPORT_STORES.includes(body.store as ImportStore)) {
    return res.status(400).json({ error: `store must be one of: ${IMPORT_STORES.join(", ")}` });
  }
  if (!body.text || typeof body.text !== "string") {
    return res.status(400).json({
      error: "body must be { store, text } — titles one per line, or CSV with a title column",
    });
  }
  const games = parseImportText(body.text);
  const result = upsertImportedGames(games, body.store as ImportStore);
  res.json({ source: body.store, fetched: games.length, ...result });
});

/**
 * A run can't start while a single game's refresh is waiting on its sources
 * (lib/enrich.ts, refreshGame). It takes a few seconds, so say so rather than
 * report that there was nothing to do. Anything requeued stays queued.
 */
const BUSY = "A game is being refreshed from the Sources panel. Try again in a few seconds.";

syncRouter.post("/sync/enrich", (_req, res) => {
  const result = startEnrichment();
  if (result.busy) return res.status(409).json({ error: BUSY });
  res.json({ ...result, progress: getEnrichProgress() });
});

// These two requeue before starting, so they're refused before touching
// anything: a 409 that had already marked the library pending would leave it
// changed with no run to show for it.
syncRouter.post("/sync/enrich/retry-failed", (_req, res) => {
  if (refreshInFlight()) return res.status(409).json({ error: BUSY });
  const requeued = retryFailed();
  const result = requeued > 0 ? startEnrichment() : { started: false };
  res.json({ requeued, ...result });
});

/** Requeue the whole library so stale ratings and lengths are re-fetched. */
syncRouter.post("/sync/enrich/refresh", (_req, res) => {
  if (refreshInFlight()) return res.status(409).json({ error: BUSY });
  const requeued = refreshAll();
  res.json({ requeued, ...startEnrichment() });
});

/** Ask HowLongToBeat again about games still missing a length, and nothing else. */
syncRouter.post("/sync/enrich/lengths", (_req, res) => {
  const result = startLengthsRetry();
  if (result.busy) return res.status(409).json({ error: BUSY });
  res.json({ ...result, progress: getEnrichProgress() });
});

/** Stop the current run after the games in flight; the rest stay queued. */
syncRouter.post("/sync/enrich/cancel", (_req, res) => {
  res.json({ ...cancelEnrichment(), progress: getEnrichProgress() });
});

syncRouter.get("/sync/status", (_req, res) => {
  const db = getDb();
  const counts = db
    .prepare(
      `SELECT
        COUNT(*) AS total,
        SUM(CASE WHEN store IN ('steam','both') THEN 1 ELSE 0 END) AS steam,
        SUM(CASE WHEN store IN ('epic','both') THEN 1 ELSE 0 END) AS epic,
        SUM(CASE WHEN store IN ('gog','itch','other') THEN 1 ELSE 0 END) AS other,
        SUM(CASE WHEN store = 'shelf' THEN 1 ELSE 0 END) AS shelf,
        SUM(CASE WHEN enrich_status = 'done' THEN 1 ELSE 0 END) AS enriched,
        SUM(CASE WHEN enrich_status = 'failed' THEN 1 ELSE 0 END) AS enrich_failed,
        SUM(CASE WHEN enrich_status = 'pending' THEN 1 ELSE 0 END) AS enrich_pending,
        SUM(CASE WHEN ${MISSING_LENGTH_WHERE} THEN 1 ELSE 0 END) AS missing_length
      FROM games`,
    )
    .get();
  res.json({
    library: counts,
    activity: activitySummary(),
    enrichment: getEnrichProgress(),
    lastRun: getLastRun(),
    interrupted: getInterruptedRun(),
    config: {
      steamConfigured: !!(getSetting("steam_api_key") && getSetting("steam_id")),
      igdbConfigured: igdbConfigured(),
      // Backup source, likely to be deprecated — see sources/rawg.ts.
      rawgConfigured: !!getSetting("rawg_api_key"),
      demo: env.demo,
    },
  });
});
