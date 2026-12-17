import { Router } from "express";
import { recordChange } from "../lib/activity.js";
import { getDb, type GameRow } from "../db.js";
import {
  listGames,
  countGames,
  AVAILABILITIES,
  PLATFORM_FILTERS,
  type Availability,
  type GameFilters,
  type PlatformFilter,
  type SortKey,
} from "../lib/library.js";
import { feedbackForApi, snoozeUntil, SNOOZE_PERIODS, type SnoozePeriod } from "../lib/feedback.js";
import { boundedNumber } from "../lib/params.js";
import { remainingHours } from "../lib/time.js";
import { effectiveRating } from "../lib/score.js";
import { sourcesFor } from "../lib/provenance.js";
import { EnrichBusyError, refreshGame } from "../lib/enrich.js";
import {
  correctionsForApi,
  effective,
  OverrideError,
  providerValues,
  setOverrides,
} from "../lib/overrides.js";

export const libraryRouter = Router();

/**
 * The Library page asks for 60 at a time. 200 leaves room for a caller that
 * wants a bigger page without letting one request serialize a whole library.
 * Omitting `limit` still returns everything — that's how the facets endpoint and
 * the taste profile read the library, and it isn't caller-controlled.
 */
const LIMIT_BOUNDS = { min: 1, max: 200, fallback: null };

/**
 * An offset past the end of the library returns nothing, which the page-reset in
 * `Library.tsx` already handles, so the ceiling is only here to keep the number
 * sane — no library reaches a million games.
 */
const OFFSET_BOUNDS = { min: 0, max: 1_000_000, fallback: null };

/**
 * Filter ceilings, in the units the columns hold: `hltb_main` is hours, and no
 * game is a thousand of them; `difficulty` is 1-5; and `minRating` is compared
 * against a 0-100 score. Like `limit` and `offset`, an out-of-range value
 * clamps rather than 400s — a bookmarked URL should still return games.
 */
const LENGTH_BOUNDS = { min: 0, max: 1000, fallback: null };
const DIFFICULTY_BOUNDS = { min: 1, max: 5, fallback: null };
const RATING_BOUNDS = { min: 0, max: 100, fallback: null };

const SORT_KEYS: SortKey[] = [
  "title",
  "rating",
  "metacritic",
  "length",
  "difficulty",
  "playtime",
  "release",
  "steam_reviews",
];

/** A game for the browser, with your corrections in place of what the sources said. */
export function toApi(raw: GameRow) {
  const g = effective(raw);
  return {
    ...g,
    remaining_hours: remainingHours(g),
    genres: JSON.parse(g.genres) as string[],
    tags: JSON.parse(g.tags) as string[],
    hidden: !!g.hidden,
    ...feedbackForApi(g),
    effective_rating: effectiveRating(g),
    effective_difficulty: g.difficulty_override ?? g.difficulty,
    ...correctionsForApi(g),
  };
}

const DAY = 86_400_000;
const RECENT = 14 * DAY;
const STALLED = 90 * DAY;

libraryRouter.get("/continue", (_req, res) => {
  const now = Date.now();
  const order = { recent: 0, ongoing: 1, stalled: 2 };
  // Owned only. A game handed back unfinished keeps its Playing status for
  // next time, but it isn't in the house to continue; one still borrowed is
  // listed in its own group below.
  const games = listGames({ status: "playing", availability: "owned" })
    .map((g) => {
      const last = g.last_played_at ? Date.parse(g.last_played_at) : 0;
      const seen = g.recent_seen_at ? Date.parse(g.recent_seen_at) : 0;
      // A recent-list observation can supersede a stale date, but cannot supply a date itself.
      const undated = seen > 0 && last < seen - RECENT;
      const latest = undated ? seen : last;
      const activity =
        latest && now - latest <= RECENT
          ? "recent"
          : !undated && last && now - last >= STALLED
            ? "stalled"
            : "ongoing";
      return {
        game: { ...toApi(g), last_played_at: undated ? null : g.last_played_at, activity },
        latest,
        rank: order[activity],
      };
    })
    .sort((a, b) => a.rank - b.rank || b.latest - a.latest)
    .map((row) => row.game);
  // Every disc at your place, whatever its status (session 8c): one you're
  // playing, one not started yet, and one finished and ready to go back are
  // all things to act on. A borrowed game you're playing is listed here
  // rather than under Recent or In progress, so it appears once. Within a
  // status, the longest-held disc comes first: it's the one your friend will
  // be asking after.
  const statusOrder: Record<GameRow["status"], number> = {
    playing: 0,
    unplayed: 1,
    finished: 2,
    abandoned: 2,
  };
  const borrowed = listGames({ availability: "borrowed" })
    .sort(
      (a, b) =>
        statusOrder[a.status] - statusOrder[b.status] ||
        (a.borrowed_at ?? "").localeCompare(b.borrowed_at ?? ""),
    )
    .map((g) => ({ ...toApi(g), activity: "borrowed" as const }));
  res.json({ games: [...games, ...borrowed] });
});

libraryRouter.get("/games", (req, res) => {
  const q = req.query;
  const filters: GameFilters = {
    store: typeof q.store === "string" ? q.store : undefined,
    // An unknown value is ignored rather than refused, like the other filters:
    // a stale bookmark should still list games.
    platform: PLATFORM_FILTERS.includes(q.platform as PlatformFilter)
      ? (q.platform as PlatformFilter)
      : undefined,
    availability: AVAILABILITIES.includes(q.availability as Availability)
      ? (q.availability as Availability)
      : undefined,
    status: typeof q.status === "string" ? q.status : undefined,
    genre: typeof q.genre === "string" ? q.genre : undefined,
    tag: typeof q.tag === "string" ? q.tag : undefined,
    search: typeof q.search === "string" ? q.search : undefined,
    maxLength: boundedNumber(q.maxLength, LENGTH_BOUNDS) ?? undefined,
    minLength: boundedNumber(q.minLength, LENGTH_BOUNDS) ?? undefined,
    maxDifficulty: boundedNumber(q.maxDifficulty, DIFFICULTY_BOUNDS) ?? undefined,
    minRating: boundedNumber(q.minRating, RATING_BOUNDS) ?? undefined,
    includeHidden: q.includeHidden === "1",
    setAside: q.setAside === "1",
  };
  const sort = SORT_KEYS.includes(q.sort as SortKey) ? (q.sort as SortKey) : "title";
  const dir =
    q.dir === "asc" ? "asc" : q.dir === "desc" ? "desc" : sort === "title" ? "asc" : "desc";
  const limit = boundedNumber(q.limit, LIMIT_BOUNDS) ?? undefined;
  const offset = boundedNumber(q.offset, OFFSET_BOUNDS) ?? undefined;
  const rows = listGames(filters, { sort, dir, limit, offset });
  // count is the total matching the filters, so paginated clients can page.
  const count = limit != null ? countGames(filters) : rows.length;
  res.json({ count, games: rows.map(toApi) });
});

libraryRouter.get("/games/facets", (_req, res) => {
  const rows = listGames({ includeHidden: true });
  const genres = new Set<string>();
  const tags = new Map<string, number>();
  for (const r of rows) {
    for (const g of JSON.parse(r.genres) as string[]) genres.add(g);
    for (const t of JSON.parse(r.tags) as string[]) tags.set(t, (tags.get(t) ?? 0) + 1);
  }
  res.json({
    genres: [...genres].sort(),
    // Only tags common enough to be useful filters
    tags: [...tags.entries()]
      .filter(([, n]) => n >= 3)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 60)
      .map(([t]) => t),
  });
});

/**
 * Earliest finish date accepted. Nothing in a game library was finished before
 * home consoles existed, so an earlier date is a typo, not history.
 */
const EARLIEST_FINISH = "1970-01-01";

/**
 * A finish date is a calendar day, `YYYY-MM-DD`, with no time attached: someone
 * filling in when they beat a game years ago knows the day at best, and an
 * invented midnight would only shift years at New Year across time zones.
 * Stats groups by `substr(finished_at, 1, 4)`, which reads this and the full
 * timestamps a status change writes alike. Returns an error message, or null.
 */
function finishDateError(value: unknown): string | null {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return "finished_at must be a date as YYYY-MM-DD, or null";
  }
  // Round-tripping catches 2019-02-30, which Date would quietly roll into March.
  const parsed = new Date(`${value}T00:00:00Z`);
  if (Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== value) {
    return "finished_at is not a real date";
  }
  if (value < EARLIEST_FINISH) return `finished_at can't be before ${EARLIEST_FINISH}`;
  // A day of slack: the server's UTC "today" can be the user's yesterday or
  // tomorrow, and a game finished tonight shouldn't be refused for it.
  const latest = new Date(Date.now() + 86_400_000).toISOString().slice(0, 10);
  if (value > latest) return "finished_at can't be in the future";
  return null;
}

libraryRouter.patch("/games/:id", (req, res) => {
  const id = Number(req.params.id);
  const db = getDb();
  const game = db.prepare("SELECT * FROM games WHERE id = ?").get(id) as GameRow | undefined;
  if (!game) return res.status(404).json({ error: "game not found" });

  const body = req.body as Partial<{
    status: string;
    hidden: boolean;
    difficulty_override: number | null;
    personal_rating: number | null;
    progress_pct: number | null;
    notes: string | null;
    finished_at: string | null;
    snooze: string | null;
    never_recommend: boolean;
    taste_feedback: string | null;
  }>;

  const sets: string[] = [];
  const params: Record<string, unknown> = { id };
  if (body.status !== undefined) {
    if (!["unplayed", "playing", "finished", "abandoned"].includes(body.status)) {
      return res.status(400).json({ error: "invalid status" });
    }
    sets.push("status = @status");
    params.status = body.status;
    if (body.status !== game.status) {
      sets.push("status_changed_at = @now");
      params.now = new Date().toISOString();
      // A date sent alongside wins: marking a game finished years after the
      // fact shouldn't file it under today.
      if (body.status === "finished" && body.finished_at === undefined) {
        sets.push("finished_at = @now");
      }
    }
  }
  if (body.hidden !== undefined) {
    // Without this, any truthy value hides a game — including the string
    // "false", which a hand-written client is more likely to send than not.
    if (typeof body.hidden !== "boolean") {
      return res.status(400).json({ error: "hidden must be true or false" });
    }
    sets.push("hidden = @hidden");
    params.hidden = body.hidden ? 1 : 0;
  }
  if (body.difficulty_override !== undefined) {
    if (
      body.difficulty_override !== null &&
      (!Number.isInteger(body.difficulty_override) ||
        body.difficulty_override < 1 ||
        body.difficulty_override > 5)
    ) {
      return res.status(400).json({ error: "difficulty_override must be 1-5 or null" });
    }
    sets.push("difficulty_override = @diff");
    params.diff = body.difficulty_override;
  }
  if (body.personal_rating !== undefined) {
    if (
      body.personal_rating !== null &&
      (!Number.isInteger(body.personal_rating) ||
        body.personal_rating < 1 ||
        body.personal_rating > 10)
    ) {
      return res.status(400).json({ error: "personal_rating must be 1-10 or null" });
    }
    sets.push("personal_rating = @rating");
    params.rating = body.personal_rating;
  }
  if (body.progress_pct !== undefined) {
    const pct = body.progress_pct;
    if (pct !== null && (!Number.isInteger(pct) || pct < 0 || pct > 100))
      return res
        .status(400)
        .json({ error: "progress_pct must be a whole percentage from 0 to 100 or null" });
    sets.push("progress_pct = @progress_pct");
    params.progress_pct = pct;
  }
  if (body.notes !== undefined) {
    if (body.notes !== null && typeof body.notes !== "string") {
      return res.status(400).json({ error: "notes must be a string or null" });
    }
    // An emptied note is a cleared note, not an empty string to store.
    const trimmed = body.notes?.trim();
    sets.push("notes = @notes");
    params.notes = trimmed ? trimmed.slice(0, 2000) : null;
  }
  if (body.finished_at !== undefined) {
    // Only a finished game has a finish date. Leaving a stale one on a game
    // moved back to playing is existing behaviour (it returns if the game is
    // finished again); setting one on a game that was never finished is not.
    if ((body.status ?? game.status) !== "finished") {
      return res.status(400).json({ error: "only a finished game has a finish date" });
    }
    if (body.finished_at !== null) {
      const error = finishDateError(body.finished_at);
      if (error) return res.status(400).json({ error });
    }
    sets.push("finished_at = @finishedAt");
    params.finishedAt = body.finished_at;
  }
  if (body.snooze !== undefined) {
    // The period, not a time: the server owns the clock, so "not tonight"
    // means the same 4am whichever client asks.
    if (body.snooze !== null && !SNOOZE_PERIODS.includes(body.snooze as SnoozePeriod)) {
      return res
        .status(400)
        .json({ error: `snooze must be one of: ${SNOOZE_PERIODS.join(", ")}, or null` });
    }
    sets.push("snoozed_until = @snoozedUntil");
    params.snoozedUntil =
      body.snooze === null ? null : snoozeUntil(body.snooze as SnoozePeriod).toISOString();
  }
  if (body.never_recommend !== undefined) {
    // Strict for the same reason as `hidden`.
    if (typeof body.never_recommend !== "boolean") {
      return res.status(400).json({ error: "never_recommend must be true or false" });
    }
    sets.push("never_recommend = @never");
    params.never = body.never_recommend ? 1 : 0;
  }
  if (body.taste_feedback !== undefined) {
    if (body.taste_feedback !== null && !["more", "less"].includes(body.taste_feedback)) {
      return res.status(400).json({ error: 'taste_feedback must be "more", "less" or null' });
    }
    sets.push("taste_feedback = @feedback");
    params.feedback = body.taste_feedback === null ? null : body.taste_feedback === "more" ? 1 : -1;
  }
  if (!sets.length) return res.status(400).json({ error: "nothing to update" });

  // The change and its activity entries together (lib/activity.ts), so
  // neither can be saved without the other.
  const updated = db.transaction(() => {
    db.prepare(`UPDATE games SET ${sets.join(", ")} WHERE id = @id`).run(params);
    const after = db.prepare("SELECT * FROM games WHERE id = ?").get(id) as GameRow;
    const now = new Date().toISOString();
    recordChange(after, "status", game.status, after.status, "manual", now, after.finished_at);
    recordChange(
      after,
      "progress",
      game.progress_pct ?? null,
      after.progress_pct ?? null,
      "manual",
      now,
    );
    return after;
  })();
  res.json(toApi(updated));
});

/**
 * Where each enriched fact on a game came from and how old it is (session 12),
 * for the card's Sources panel, with the values themselves.
 */
libraryRouter.get("/games/:id/sources", (req, res) => {
  const game = getDb().prepare("SELECT * FROM games WHERE id = ?").get(Number(req.params.id)) as
    GameRow | undefined;
  if (!game) return res.status(404).json({ error: "game not found" });
  // The values come with their sources, from the same read: the card's copy of
  // the game may be older than an enrichment run that has since replaced them.
  res.json(sourcesResponse(game));
});

/**
 * The detail view's data: the game with your corrections in place, what each
 * source said underneath them, and who said it. One read, so the three agree.
 */
function sourcesResponse(game: GameRow) {
  return { game: toApi(game), provider: providerValues(game), fields: sourcesFor(game) };
}

/**
 * Correct a fact or clear a correction (session 13): `{ "tags": [...] }` sets
 * one, `{ "tags": null }` clears it. Answers like GET .../sources, so the
 * panel shows the provider value a cleared correction falls back to.
 */
libraryRouter.patch("/games/:id/overrides", (req, res) => {
  const id = Number(req.params.id);
  const db = getDb();
  if (!db.prepare("SELECT 1 FROM games WHERE id = ?").get(id)) {
    return res.status(404).json({ error: "game not found" });
  }
  const body: unknown = req.body;
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return res.status(400).json({ error: "send an object of corrections" });
  }
  try {
    setOverrides(id, body as Record<string, unknown>);
  } catch (err) {
    if (err instanceof OverrideError) return res.status(400).json({ error: err.message });
    throw err;
  }
  res.json(sourcesResponse(db.prepare("SELECT * FROM games WHERE id = ?").get(id) as GameRow));
});

/**
 * Ask every source about one game again, now, and answer with the game, its
 * sources and what each source did. Waits for the answers: a single game takes
 * a few seconds, which is shorter than polling a queue for it.
 */
libraryRouter.post("/games/:id/refresh", async (req, res) => {
  const id = Number(req.params.id);
  try {
    const outcome = await refreshGame(id);
    if (!outcome) return res.status(404).json({ error: "game not found" });
    const game = getDb().prepare("SELECT * FROM games WHERE id = ?").get(id) as GameRow;
    res.json({ ...sourcesResponse(game), outcome });
  } catch (err) {
    if (err instanceof EnrichBusyError) return res.status(409).json({ error: err.message });
    // Express 4 doesn't catch a rejected async handler, so answer here.
    res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
  }
});
