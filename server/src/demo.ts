import { getDb, type GameRow } from "./db.js";
import { normalizeTitle } from "./lib/match.js";
import { deriveDifficulty } from "./lib/difficulty.js";
import { promoteStartedGames } from "./lib/library.js";
import { addToQueue } from "./lib/queue.js";
import { recordAll } from "./lib/provenance.js";
import { gameRef, recordChange, recordPlaytime } from "./lib/activity.js";
import { setRecapVisit } from "./lib/recap.js";

/**
 * DEMO=1 seed data: a realistic spread of games so the UI and every
 * recommendation mode can be exercised without any API keys.
 */

interface DemoGame {
  title: string;
  store: "steam" | "epic" | "both" | "shelf";
  /** Shelf games only: which console, and whether the disc is here yet. */
  shelf?: { platform: "wii" | "gamecube"; borrowed?: boolean };
  playtime: number; // minutes
  metacritic: number | null;
  steamPct?: number;
  steamCount?: number;
  main: number | null;
  extra?: number;
  completionist?: number;
  released: string;
  genres: string[];
  tags: string[];
  /** Finished or dropped this many days ago, for History (session 16). */
  ended?: { status: "finished" | "abandoned"; daysAgo: number };
}

const DEMO_GAMES: DemoGame[] = [
  {
    title: "Hades",
    store: "both",
    playtime: 90,
    metacritic: 93,
    steamPct: 98,
    steamCount: 250000,
    main: 21,
    extra: 44,
    completionist: 96,
    released: "2020-09-17",
    genres: ["Action", "RPG", "Indie"],
    tags: ["Roguelite", "Difficult", "Story Rich"],
  },
  {
    title: "Portal 2",
    store: "steam",
    playtime: 0,
    metacritic: 95,
    steamPct: 98,
    steamCount: 400000,
    main: 8.5,
    extra: 13,
    completionist: 21,
    released: "2011-04-18",
    genres: ["Puzzle", "Adventure"],
    tags: ["Story Rich", "Co-op", "Funny"],
  },
  {
    title: "The Witcher 3: Wild Hunt",
    store: "steam",
    playtime: 300,
    metacritic: 92,
    steamPct: 96,
    steamCount: 700000,
    main: 51,
    extra: 103,
    completionist: 173,
    released: "2015-05-18",
    genres: ["RPG", "Adventure"],
    tags: ["Open World", "Story Rich", "Atmospheric"],
  },
  {
    title: "Celeste",
    store: "steam",
    playtime: 30,
    metacritic: 92,
    steamPct: 97,
    steamCount: 80000,
    main: 8,
    extra: 12,
    completionist: 37,
    released: "2018-01-25",
    genres: ["Platformer", "Indie"],
    tags: ["Difficult", "Precision", "Pixel Graphics"],
  },
  {
    title: "Stardew Valley",
    store: "steam",
    playtime: 4000,
    metacritic: 89,
    steamPct: 98,
    steamCount: 600000,
    main: 52,
    extra: 96,
    completionist: 156,
    released: "2016-02-26",
    genres: ["Simulation", "RPG", "Indie"],
    tags: ["Relaxing", "Farming Sim", "Cozy"],
  },
  {
    title: "Dark Souls III",
    store: "steam",
    playtime: 60,
    metacritic: 89,
    steamPct: 94,
    steamCount: 200000,
    main: 32,
    extra: 49,
    completionist: 105,
    released: "2016-04-11",
    genres: ["Action", "RPG"],
    tags: ["Souls-like", "Difficult", "Dark Fantasy"],
  },
  {
    title: "Firewatch",
    store: "steam",
    playtime: 0,
    metacritic: 81,
    steamPct: 92,
    steamCount: 60000,
    main: 4,
    extra: 5,
    completionist: 7,
    released: "2016-02-09",
    genres: ["Adventure", "Indie"],
    tags: ["Walking Simulator", "Story Rich", "Atmospheric"],
  },
  {
    title: "Control",
    store: "epic",
    playtime: 0,
    metacritic: 82,
    main: 12,
    extra: 19,
    completionist: 27,
    released: "2019-08-27",
    genres: ["Action", "Adventure"],
    tags: ["Supernatural", "Story Rich", "Third Person"],
  },
  {
    title: "Alan Wake 2",
    store: "epic",
    playtime: 0,
    metacritic: 89,
    main: 17,
    extra: 24,
    completionist: 31,
    released: "2023-10-27",
    genres: ["Action", "Adventure"],
    tags: ["Survival Horror", "Story Rich", "Atmospheric"],
  },
  {
    title: "Slay the Spire",
    store: "steam",
    playtime: 1500,
    metacritic: 89,
    steamPct: 97,
    steamCount: 120000,
    main: 24,
    extra: 70,
    completionist: 194,
    released: "2019-01-23",
    genres: ["Card", "Strategy", "Indie"],
    tags: ["Roguelike", "Deckbuilding", "Turn-Based"],
  },
  {
    title: "Outer Wilds",
    store: "epic",
    playtime: 15,
    metacritic: 85,
    main: 17,
    extra: 22,
    completionist: 28,
    released: "2019-05-28",
    genres: ["Adventure", "Indie"],
    tags: ["Exploration", "Space", "Mystery"],
  },
  {
    title: "Vampire Survivors",
    store: "steam",
    playtime: 45,
    metacritic: 87,
    steamPct: 98,
    steamCount: 250000,
    main: 17,
    extra: 40,
    completionist: 76,
    released: "2022-10-20",
    genres: ["Action", "Casual", "Indie"],
    tags: ["Roguelite", "Casual", "Pixel Graphics"],
  },
  {
    title: "Sekiro: Shadows Die Twice",
    store: "steam",
    playtime: 0,
    metacritic: 90,
    steamPct: 95,
    steamCount: 300000,
    main: 30,
    extra: 44,
    completionist: 69,
    released: "2019-03-22",
    genres: ["Action", "Adventure"],
    tags: ["Souls-like", "Difficult", "Ninja"],
  },
  {
    title: "Disco Elysium",
    store: "steam",
    playtime: 100,
    metacritic: 91,
    steamPct: 95,
    steamCount: 90000,
    main: 22,
    extra: 32,
    completionist: 48,
    released: "2019-10-15",
    genres: ["RPG", "Adventure"],
    tags: ["Story Rich", "Point and Click", "Detective"],
  },
  {
    title: "A Short Hike",
    store: "epic",
    playtime: 0,
    metacritic: 88,
    main: 1.7,
    extra: 2.5,
    completionist: 4.4,
    released: "2019-07-30",
    genres: ["Adventure", "Indie", "Casual"],
    tags: ["Relaxing", "Cozy", "Exploration"],
  },
  {
    title: "Deep Rock Galactic",
    store: "steam",
    playtime: 600,
    metacritic: 85,
    steamPct: 97,
    steamCount: 200000,
    main: null,
    released: "2020-05-13",
    genres: ["Action", "Shooter"],
    tags: ["Online Co-op", "Mining", "Funny"],
  },
  {
    title: "Return of the Obra Dinn",
    store: "steam",
    playtime: 0,
    metacritic: 89,
    steamPct: 96,
    steamCount: 30000,
    main: 8.5,
    extra: 10.5,
    completionist: 13,
    released: "2018-10-18",
    genres: ["Puzzle", "Adventure", "Indie"],
    tags: ["Detective", "Mystery", "Story Rich"],
  },
  {
    title: "Cuphead",
    store: "steam",
    playtime: 20,
    metacritic: 88,
    steamPct: 95,
    steamCount: 100000,
    main: 11,
    extra: 15.5,
    completionist: 27,
    released: "2017-09-29",
    genres: ["Platformer", "Action", "Indie"],
    tags: ["Difficult", "Bullet Hell", "Cartoon", "Local Co-Op"],
  },
  {
    title: "Half-Life 2",
    store: "steam",
    playtime: 0,
    metacritic: 96,
    steamPct: 97,
    steamCount: 150000,
    main: 13,
    extra: 15.5,
    completionist: 21,
    released: "2004-11-16",
    genres: ["Shooter", "Action"],
    tags: ["Story Rich", "Sci-fi", "Classic"],
  },
  {
    title: "Baldur's Gate 3",
    store: "steam",
    playtime: 30,
    metacritic: 96,
    steamPct: 96,
    steamCount: 500000,
    main: 72,
    extra: 118,
    completionist: 202,
    released: "2023-08-03",
    genres: ["RPG", "Strategy"],
    tags: ["Story Rich", "Turn-Based", "Fantasy"],
  },
  {
    title: "Untitled Goose Game",
    store: "epic",
    playtime: 0,
    metacritic: 81,
    main: 3,
    extra: 4.5,
    completionist: 8,
    released: "2019-09-20",
    genres: ["Puzzle", "Indie", "Casual"],
    tags: ["Funny", "Casual", "Stealth"],
  },
  {
    title: "Lorelei and the Laser Eyes",
    store: "steam",
    playtime: 0,
    metacritic: 91,
    steamPct: 92,
    steamCount: 4000,
    main: 13.5,
    extra: 16,
    completionist: 18.5,
    released: "2024-05-16",
    genres: ["Puzzle", "Adventure", "Indie"],
    tags: ["Mystery", "Story Rich", "Surreal"],
  },
  // One finished and one dropped during the demo's recorded weeks, so History
  // and the year in review have a finish and an abandon to show.
  {
    title: "Inscryption",
    store: "steam",
    playtime: 840,
    metacritic: 85,
    steamPct: 96,
    steamCount: 60000,
    main: 12,
    extra: 17,
    completionist: 31,
    released: "2021-10-19",
    genres: ["Strategy", "Adventure", "Indie"],
    tags: ["Card Game", "Deckbuilding", "Horror", "Puzzle"],
    ended: { status: "finished", daysAgo: 9 },
  },
  {
    title: "Spiritfarer",
    store: "steam",
    playtime: 270,
    metacritic: 84,
    steamPct: 95,
    steamCount: 30000,
    main: 27,
    extra: 33,
    completionist: 40,
    released: "2020-08-18",
    genres: ["Simulation", "Adventure", "Indie"],
    tags: ["Cozy", "Management", "Emotional"],
    ended: { status: "abandoned", daysAgo: 23 },
  },
  // The borrowed shelf (session 8a): discs a friend lends out. Wii Sports is
  // borrowed, so it's offered with the shelf switch off; the rest need it on.
  {
    title: "Super Mario Galaxy",
    store: "shelf",
    shelf: { platform: "wii" },
    playtime: 0,
    metacritic: 97,
    main: 14.5,
    extra: 30,
    completionist: 52,
    released: "2007-11-12",
    genres: ["Platform", "Adventure"],
    // Co-Star mode: a second player on the same Wii. Lets the demo show a
    // borrowable disc in Play together's local list (session 15).
    tags: ["3D Platformer", "Family Friendly", "Colorful", "Local Co-Op"],
  },
  {
    title: "Wii Sports",
    store: "shelf",
    shelf: { platform: "wii", borrowed: true },
    playtime: 0,
    metacritic: 76,
    main: 6,
    released: "2006-11-19",
    genres: ["Sports"],
    tags: ["Local Multiplayer", "Party", "Casual"],
  },
  {
    title: "Metroid Prime",
    store: "shelf",
    shelf: { platform: "gamecube" },
    playtime: 0,
    metacritic: 97,
    main: 15,
    extra: 18,
    completionist: 22,
    released: "2002-11-17",
    genres: ["Shooter", "Adventure"],
    tags: ["Exploration", "Atmospheric", "Metroidvania"],
  },
  {
    title: "Eternal Darkness: Sanity's Requiem",
    store: "shelf",
    shelf: { platform: "gamecube" },
    playtime: 0,
    metacritic: 92,
    main: 17,
    extra: 22,
    completionist: 33,
    released: "2002-06-23",
    genres: ["Adventure"],
    tags: ["Horror", "Story Rich", "Psychological Horror"],
  },
];

export function seedDemoData(): number {
  const db = getDb();
  const count = (db.prepare("SELECT COUNT(*) AS n FROM games").get() as { n: number }).n;
  if (count > 0) return 0;

  const insert = db.prepare(`
    INSERT INTO games (
      title, normalized_title, store, steam_appid, playtime_minutes,
      metacritic, steam_review_pct, steam_review_count,
      hltb_main, hltb_extra, hltb_completionist,
      difficulty, genres, tags, release_date, cover_url,
      enrich_status, last_synced, platform, ownership, borrowed_at, shelf_source
    ) VALUES (
      @title, @norm, @store, NULL, @playtime,
      @metacritic, @steamPct, @steamCount,
      @main, @extra, @completionist,
      @difficulty, @genres, @tags, @released, NULL,
      'done', @now, @platform, @ownership, @borrowedAt, @shelfSource
    )
  `);
  const now = new Date().toISOString();
  const tx = db.transaction(() => {
    for (const g of DEMO_GAMES) {
      const info = insert.run({
        title: g.title,
        norm: normalizeTitle(g.title),
        store: g.store,
        playtime: g.playtime,
        metacritic: g.metacritic,
        steamPct: g.steamPct ?? null,
        steamCount: g.steamCount ?? null,
        main: g.main,
        extra: g.extra ?? null,
        completionist: g.completionist ?? null,
        difficulty: deriveDifficulty(g.genres, g.tags),
        genres: JSON.stringify(g.genres),
        tags: JSON.stringify(g.tags),
        released: g.released,
        now,
        platform: g.shelf?.platform ?? "pc",
        ownership: g.shelf ? (g.shelf.borrowed ? "borrowed" : "borrowable") : "owned",
        // A few days ago, so the card has something to say about it.
        borrowedAt: g.shelf?.borrowed ? new Date(Date.now() - 5 * 86_400_000).toISOString() : null,
        shelfSource: g.shelf ? "pasted" : null,
      });
      // Credited to the demo, not to IGDB or HLTB: the figures are curated, not fetched.
      const id = Number(info.lastInsertRowid);
      recordAll(id, db.prepare("SELECT * FROM games WHERE id = ?").get(id) as GameRow, {
        source: "demo",
        at: now,
      });
    }
  });
  tx();
  // Two shelf discs on the shortlist, so the Shortlist page has a To borrow
  // list to show (session 8c).
  for (const title of ["Metroid Prime", "Super Mario Galaxy"]) {
    const row = db.prepare("SELECT id FROM games WHERE title = ?").get(title) as { id: number };
    addToQueue(row.id);
  }
  seedDemoHistory();
  // Ten days ago, so a fresh demo opens on "Since you were last here" with
  // the last week and a half of its history in it (session 17).
  setRecapVisit(new Date(Date.now() - 10 * 86_400_000).toISOString());
  return DEMO_GAMES.length;
}

/** How far back the demo's made-up history starts, and how often it "synced". */
const HISTORY_DAYS = 42;
const SYNC_EVERY_DAYS = 3;

/**
 * A few weeks of syncs, written through the same recorders a real sync uses,
 * so History and the year in review have something to show (session 16). Like
 * the rest of the demo it's a curated fiction: each played game's counter
 * climbs from 60% of its demo playtime to all of it, on the days that game
 * "was played", so entries add up to exactly what the library says.
 */
function seedDemoHistory() {
  const db = getDb();
  const day = 86_400_000;
  const start = Date.now() - HISTORY_DAYS * day;
  const at = (days: number) => new Date(start + days * day).toISOString();
  db.prepare("UPDATE sync_meta SET value = ? WHERE key = 'activity_since'").run(at(0));

  // Only games with an evening's worth of hours: a week of two-minute entries
  // for every game in the library reads like noise, not like anyone's month.
  const played = DEMO_GAMES.filter((g) => g.playtime >= 90 && !g.shelf).map((g, i) => ({
    game: g,
    id: (db.prepare("SELECT id FROM games WHERE title = ?").get(g.title) as { id: number }).id,
    // Games take turns: each is played on about one sync in three, offset so
    // the weeks differ, and nothing after it ended.
    playsOn: (sync: number) =>
      (sync + i) % 3 === 0 && (!g.ended || sync * SYNC_EVERY_DAYS < HISTORY_DAYS - g.ended.daysAgo),
  }));
  const syncs = Math.floor(HISTORY_DAYS / SYNC_EVERY_DAYS);
  db.transaction(() => {
    for (const p of played) {
      const base = Math.round(p.game.playtime * 0.6);
      const sessions = Array.from({ length: syncs }, (_, k) => k + 1).filter(p.playsOn);
      // Every sync sees every game, as a real one does, so each entry's
      // period starts at the sync just before it.
      for (let sync = 0, done = 0; sync <= syncs; sync++) {
        if (sessions.includes(sync)) done++;
        const counter = base + Math.round(((p.game.playtime - base) * done) / sessions.length);
        recordPlaytime(gameRef(p.id), counter, at(sync * SYNC_EVERY_DAYS));
      }
    }
  })();
  // Several demo games carry real playtime, so apply the same rule a sync would
  // — otherwise "Tonight" is the one mode a fresh demo can't demonstrate.
  promoteStartedGames(at(0));

  for (const g of DEMO_GAMES.filter((g) => g.ended)) {
    const when = at(HISTORY_DAYS - g.ended!.daysAgo);
    db.transaction(() => {
      const row = db.prepare("SELECT id, status FROM games WHERE title = ?").get(g.title) as {
        id: number;
        status: string;
      };
      const finishedAt = g.ended!.status === "finished" ? when : null;
      db.prepare(
        "UPDATE games SET status = ?, status_changed_at = ?, finished_at = ? WHERE id = ?",
      ).run(g.ended!.status, when, finishedAt, row.id);
      recordChange(
        gameRef(row.id),
        "status",
        row.status,
        g.ended!.status,
        "manual",
        when,
        finishedAt,
      );
    })();
  }
}
