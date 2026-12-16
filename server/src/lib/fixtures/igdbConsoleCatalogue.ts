import type { IgdbCatalogueGame } from "../../sources/igdb.js";

/**
 * IGDB entries in the shape the catalogue fetch asks for
 * (sources/igdb.ts, CATALOGUE_FIELDS).
 *
 * HAND-WRITTEN, not recorded. The sandbox this was built in had no IGDB keys,
 * so these follow IGDB's documented fields and what its site shows for each
 * game; ids, ratings and dates are close to IGDB's but not copied from a
 * response. Replace them with recorded responses once a real fetch has been
 * made (see the 8b session notes in docs/plans/2026-12-work-plan.md).
 *
 * Platform ids: Wii 5, GameCube 21, Wii U 41, N64 4, PS2 8, PC 6.
 * Regions: 1 Europe, 2 North America, 5 Japan, 8 worldwide.
 */

export const day = (iso: string) => Date.parse(`${iso}T00:00:00Z`) / 1000;

/** A plain retail Wii game. */
export const SUPER_MARIO_GALAXY: IgdbCatalogueGame = {
  id: 1077,
  name: "Super Mario Galaxy",
  game_type: { id: 0, type: "Main Game" },
  aggregated_rating: 96.6,
  rating: 93.2,
  first_release_date: day("2007-11-01"),
  platforms: [5],
  release_dates: [
    { platform: 5, region: 5, release_region: { id: 5, region: "japan" }, date: day("2007-11-01") },
    {
      platform: 5,
      region: 2,
      release_region: { id: 2, region: "north_america" },
      date: day("2007-11-12"),
    },
  ],
  keywords: [{ name: "gravity" }, { name: "space" }],
};

/**
 * A retail port with its own entry. Many good Wii discs are ports, so this
 * has to be accepted.
 */
export const RE4_WII_EDITION: IgdbCatalogueGame = {
  id: 9726,
  name: "Biohazard 4: Wii Edition",
  game_type: { id: 11, type: "Port" },
  aggregated_rating: 91,
  first_release_date: day("2007-05-31"),
  platforms: [5],
  release_dates: [
    { platform: 5, region: 5, date: day("2007-05-31") },
    { platform: 5, region: 2, date: day("2007-06-19") },
  ],
  // IGDB's main name here is the Japanese one; the shelf should say what the
  // North American box says.
  game_localizations: [
    { name: "Biohazard 4: Wii Edition", region: { name: "Japan", identifier: "ja_JP" } },
    {
      name: "Resident Evil 4: Wii Edition",
      region: { name: "North America", identifier: "en_US" },
    },
  ],
};

/** On the GameCube and later the PC: only the GameCube release matters. */
export const RE4: IgdbCatalogueGame = {
  id: 974,
  name: "Resident Evil 4",
  game_type: { id: 0, type: "Main Game" },
  aggregated_rating: 95,
  rating: 92,
  first_release_date: day("2005-01-11"),
  platforms: [21, 8, 6],
  release_dates: [
    { platform: 21, region: 2, date: day("2005-01-11") },
    { platform: 8, region: 2, date: day("2005-10-25") },
  ],
};

/** On both consoles, released in North America on both: one shelf entry each. */
export const TWILIGHT_PRINCESS: IgdbCatalogueGame = {
  id: 1029,
  name: "The Legend of Zelda: Twilight Princess",
  game_type: { id: 0, type: "Main Game" },
  aggregated_rating: 95,
  rating: 90,
  first_release_date: day("2006-11-19"),
  platforms: [5, 21],
  release_dates: [
    { platform: 5, region: 2, date: day("2006-11-19") },
    { platform: 21, region: 2, date: day("2006-12-11") },
  ],
};

/** WiiWare: listed as a plain Wii game, marked only by a keyword. */
export const WORLD_OF_GOO: IgdbCatalogueGame = {
  id: 1854,
  name: "World of Goo",
  game_type: { id: 0, type: "Main Game" },
  aggregated_rating: 91,
  first_release_date: day("2008-10-13"),
  platforms: [5, 6],
  release_dates: [{ platform: 5, region: 2, date: day("2008-10-13") }],
  keywords: [{ name: "physics" }, { name: "WiiWare" }],
};

/**
 * A Virtual Console release: a Wii date on the original N64 game's entry, with
 * no keyword to say so.
 */
export const SUPER_MARIO_64: IgdbCatalogueGame = {
  id: 1074,
  name: "Super Mario 64",
  game_type: { id: 0, type: "Main Game" },
  aggregated_rating: 96,
  first_release_date: day("1996-06-23"),
  platforms: [4, 5, 41],
  release_dates: [
    { platform: 4, region: 2, date: day("1996-09-29") },
    { platform: 5, region: 2, date: day("2006-11-19") },
  ],
};

/** Only ever released in Japan. */
export const CAPTAIN_RAINBOW: IgdbCatalogueGame = {
  id: 20001,
  name: "Captain Rainbow",
  game_type: { id: 0, type: "Main Game" },
  rating: 75,
  first_release_date: day("2008-08-28"),
  platforms: [5],
  release_dates: [{ platform: 5, region: 5, date: day("2008-08-28") }],
};

/**
 * Released in North America, but not on the Wii: the Wii disc came out in
 * Japan and Europe, and North America only got it on the Wii U.
 */
export const FATAL_FRAME_II_WII: IgdbCatalogueGame = {
  id: 20002,
  name: "Fatal Frame II: Deep Crimson Butterfly",
  game_type: { id: 8, type: "Remake" },
  aggregated_rating: 70,
  first_release_date: day("2012-06-28"),
  platforms: [5, 41],
  release_dates: [
    { platform: 5, region: 5, date: day("2012-06-28") },
    { platform: 5, region: 1, date: day("2012-06-29") },
    { platform: 41, region: 2, date: day("2016-12-15") },
  ],
};

/** Downloadable content listed against the Wii. */
export const ROCK_BAND_DLC: IgdbCatalogueGame = {
  id: 20003,
  name: "Rock Band Track Pack: Classic Rock",
  game_type: { id: 1, type: "DLC" },
  rating: 70,
  platforms: [5],
  release_dates: [{ platform: 5, region: 2, date: day("2009-07-14") }],
};

/** A bundle of two discs, which are on the shelf as games of their own. */
export const METROID_BUNDLE: IgdbCatalogueGame = {
  id: 20004,
  name: "Metroid Prime + Metroid Fusion Bundle",
  game_type: { id: 3, type: "Bundle" },
  aggregated_rating: 95,
  platforms: [21],
  release_dates: [{ platform: 21, region: 2, date: day("2003-11-17") }],
};

/** No rating from critics or players. Unrated discs are still added. */
export const UNRATED_WII_GAME: IgdbCatalogueGame = {
  id: 20005,
  name: "Cocoto Kart Racer",
  game_type: { id: 0, type: "Main Game" },
  first_release_date: day("2008-02-26"),
  platforms: [5],
  release_dates: [{ platform: 5, region: 2, date: day("2008-02-26") }],
};

/** Only a worldwide date: IGDB can't say it came out in North America. */
export const WORLDWIDE_ONLY: IgdbCatalogueGame = {
  id: 20006,
  name: "Pinball Hall of Fame: The Williams Collection",
  game_type: { id: 0, type: "Main Game" },
  aggregated_rating: 77,
  platforms: [5],
  release_dates: [{ platform: 5, region: 8, date: day("2008-10-21") }],
};

/** Listed on the GameCube with no release dates at all. */
export const NO_RELEASE_DATES: IgdbCatalogueGame = {
  id: 20007,
  name: "Cubivore: Survival of the Fittest",
  game_type: { id: 0, type: "Main Game" },
  rating: 72,
  platforms: [21],
};

/** An older entry with only the deprecated `category` field (11 = port). */
export const CATEGORY_ONLY_PORT: IgdbCatalogueGame = {
  id: 20008,
  name: "Okami",
  category: 11,
  aggregated_rating: 90,
  first_release_date: day("2008-04-15"),
  platforms: [5],
  release_dates: [{ platform: 5, region: 2, date: day("2008-04-15") }],
};

/** Announced and cancelled. */
export const CANCELLED: IgdbCatalogueGame = {
  id: 20009,
  name: "Project H.A.M.M.E.R.",
  game_type: { id: 0, type: "Main Game" },
  game_status: { id: 6, status: "Cancelled" },
  platforms: [5],
  release_dates: [{ platform: 5, region: 2 }],
};

/** A Wii game with a rating set per test, for the cutoff. */
export function ratedWiiGame(id: number, name: string, rating: number | null): IgdbCatalogueGame {
  return {
    id,
    name,
    game_type: { id: 0, type: "Main Game" },
    ...(rating == null ? {} : { aggregated_rating: rating }),
    platforms: [5],
    release_dates: [{ platform: 5, region: 2, date: day("2009-03-01") }],
  };
}

export const CATALOGUE: IgdbCatalogueGame[] = [
  SUPER_MARIO_GALAXY,
  RE4_WII_EDITION,
  RE4,
  TWILIGHT_PRINCESS,
  WORLD_OF_GOO,
  SUPER_MARIO_64,
  CAPTAIN_RAINBOW,
  FATAL_FRAME_II_WII,
  ROCK_BAND_DLC,
  METROID_BUNDLE,
  UNRATED_WII_GAME,
  WORLDWIDE_ONLY,
  NO_RELEASE_DATES,
  CATEGORY_ONLY_PORT,
  CANCELLED,
];
