import { Router } from "express";
import { getDb } from "../db.js";
import { listGames, MINE_SQL } from "../lib/library.js";
import { computeTasteProfile, tasteHighlights } from "../lib/taste.js";
import { EFFECTIVE_SQL } from "../lib/overrides.js";
import { currentYear, historyPage, yearInReview } from "../lib/history.js";
import { boundedNumber } from "../lib/params.js";

/** Main-story length with your correction in place (lib/overrides.ts). */
const LENGTH = EFFECTIVE_SQL.hltb_main;

export const statsRouter = Router();

/*
 * Stats describe your library, which is what you own plus what you've
 * borrowed (MINE_SQL in every query). A friend's shelf can hold hundreds of
 * unplayed discs, and counting them would make every backlog figure here about
 * their collection.
 */

statsRouter.get("/stats", (_req, res) => {
  const db = getDb();

  const byStatus = db
    .prepare(
      `SELECT status, COUNT(*) AS n FROM games WHERE hidden = 0 AND ${MINE_SQL} GROUP BY status`,
    )
    .all() as { status: string; n: number }[];
  const statusCounts: Record<string, number> = {
    unplayed: 0,
    playing: 0,
    finished: 0,
    abandoned: 0,
  };
  for (const row of byStatus) statusCounts[row.status] = row.n;

  // Finishes grouped by year; games marked finished before timestamps existed
  // have no finished_at and are reported under `untracked`.
  const finishedByYear = db
    .prepare(
      `SELECT substr(finished_at, 1, 4) AS year, COUNT(*) AS n
       FROM games WHERE status = 'finished' AND finished_at IS NOT NULL AND ${MINE_SQL}
       GROUP BY year ORDER BY year`,
    )
    .all() as { year: string; n: number }[];
  const untrackedFinishes = (
    db
      .prepare(
        `SELECT COUNT(*) AS n FROM games WHERE status = 'finished' AND finished_at IS NULL AND ${MINE_SQL}`,
      )
      .get() as { n: number }
  ).n;

  const backlog = db
    .prepare(
      `SELECT COUNT(*) AS games,
        SUM(COALESCE(${LENGTH}, 0)) AS known_hours,
        SUM(CASE WHEN ${LENGTH} IS NULL THEN 1 ELSE 0 END) AS unknown_length
       FROM games WHERE hidden = 0 AND status = 'unplayed' AND ${MINE_SQL}`,
    )
    .get() as { games: number; known_hours: number | null; unknown_length: number };

  const playtime =
    (
      db.prepare(`SELECT SUM(playtime_minutes) AS m FROM games WHERE ${MINE_SQL}`).get() as {
        m: number | null;
      }
    ).m ?? 0;

  const decided = statusCounts.finished + statusCounts.abandoned;

  const recentFinishes = db
    .prepare(
      `SELECT id, title, finished_at FROM games
       WHERE status = 'finished' AND finished_at IS NOT NULL AND ${MINE_SQL}
       ORDER BY finished_at DESC LIMIT 5`,
    )
    .all() as { id: number; title: string; finished_at: string }[];

  // Backlog hours previously counted only games with a known length, quietly
  // understating a backlog whose unsized half might be the bigger part of it.
  // The median of what we do know is a fairer stand-in than the mean, which a
  // couple of 200-hour RPGs would drag upward.
  const knownLengths = (
    db
      .prepare(
        `SELECT ${LENGTH} AS hltb_main FROM games
         WHERE hidden = 0 AND status = 'unplayed' AND ${LENGTH} IS NOT NULL AND ${MINE_SQL}
         ORDER BY 1`,
      )
      .all() as { hltb_main: number }[]
  ).map((r) => r.hltb_main);
  // An even count has two middles; the median is their mean. Taking the upper
  // one alone overstated it — 4/10/20/100 said 20 rather than 15.
  const mid = Math.floor(knownLengths.length / 2);
  const medianLength = !knownLengths.length
    ? null
    : knownLengths.length % 2
      ? knownLengths[mid]
      : (knownLengths[mid - 1] + knownLengths[mid]) / 2;
  const estimatedHours =
    medianLength != null
      ? Math.round((backlog.known_hours ?? 0) + backlog.unknown_length * medianLength)
      : null;

  // Playtime by genre. Genres are a JSON array, so a game with three of them
  // contributes its full playtime to each — these are overlapping buckets, not
  // a partition, and the UI says so.
  const byGenre = db
    .prepare(
      `SELECT json_each.value AS genre,
              COUNT(*) AS games,
              SUM(games.playtime_minutes) AS minutes
       FROM games, json_each(${EFFECTIVE_SQL.genres})
       WHERE games.hidden = 0 AND ${MINE_SQL}
       GROUP BY genre
       HAVING minutes > 0
       ORDER BY minutes DESC
       LIMIT 8`,
    )
    .all() as { genre: string; games: number; minutes: number }[];

  const thisYear = String(new Date().getFullYear());
  const lastYear = String(new Date().getFullYear() - 1);
  const finishedThisYear = finishedByYear.find((r) => r.year === thisYear)?.n ?? 0;
  const finishedLastYear = finishedByYear.find((r) => r.year === lastYear)?.n ?? 0;

  const rated = db
    .prepare(
      `SELECT COUNT(*) AS n, AVG(personal_rating) AS avg
       FROM games WHERE personal_rating IS NOT NULL AND ${MINE_SQL}`,
    )
    .get() as { n: number; avg: number | null };
  const topRated = db
    .prepare(
      `SELECT id, title, personal_rating FROM games
       WHERE personal_rating IS NOT NULL AND ${MINE_SQL}
       ORDER BY personal_rating DESC, title LIMIT 5`,
    )
    .all() as { id: number; title: string; personal_rating: number }[];

  // Surfaced so the model isn't a black box quietly reordering the library.
  const profile = computeTasteProfile(listGames({ includeHidden: true }));
  const highlights = tasteHighlights(profile);

  res.json({
    statusCounts,
    finishedByYear,
    untrackedFinishes,
    finishedThisYear,
    finishedLastYear,
    backlog: {
      games: backlog.games,
      knownHours: Math.round(backlog.known_hours ?? 0),
      unknownLength: backlog.unknown_length,
      estimatedHours,
      // Rounded for display only, to one decimal like the HowLongToBeat
      // lengths it comes from, so Stats doesn't print "12.75h". The estimate
      // above uses the exact value: rounding first multiplies the error by
      // every unsized game.
      medianLength: medianLength != null ? Math.round(medianLength * 10) / 10 : null,
    },
    genres: byGenre.map((g) => ({
      genre: g.genre,
      games: g.games,
      hours: Math.round(g.minutes / 6) / 10,
    })),
    personal: {
      rated: rated.n,
      average: rated.avg != null ? Math.round(rated.avg * 10) / 10 : null,
      top: topRated,
    },
    taste: {
      observations: profile.observations,
      baseline: Math.round(profile.globalRate * 100),
      liked: highlights.liked,
      disliked: highlights.disliked,
    },
    totalPlaytimeHours: Math.round(playtime / 6) / 10,
    abandonmentRate: decided > 0 ? Math.round((statusCounts.abandoned / decided) * 100) : null,
    recentFinishes,
  });
});

/** History, week by week, newest first (lib/history.ts). */
statsRouter.get("/history", (req, res) => {
  const offset = Math.floor(boundedNumber(req.query.offset, { min: 0, max: 10_000, fallback: 0 }));
  res.json(historyPage(offset));
});

/** A year in review; this year unless another is asked for. */
statsRouter.get("/stats/year", (req, res) => {
  // The year entries are filed under (lib/history.ts), not the local one. One
  // more is allowed: a finish date may be a day ahead of UTC (routes/library.ts),
  // so on 31 December the picker can offer next year, and should get it.
  const thisYear = currentYear();
  // The same floor as a finish date (routes/library.ts): nothing earlier is history.
  const year = Math.floor(
    boundedNumber(req.query.year, { min: 1970, max: thisYear + 1, fallback: thisYear }),
  );
  res.json(yearInReview(year));
});
