// These parsers have no database or network dependencies. The friend's file
// stays in this tab, and only the fields used by the comparison survive parsing.
import { splitCsvLine, splitCsvRecords } from "../../server/src/lib/import";
import { normalizeTitle } from "../../server/src/lib/match";
import { playModes } from "../../server/src/lib/playModes";
import { STORE_LABEL, type Game } from "./api";

export interface SharedGame {
  title: string;
  store: Game["store"];
  steam_appid: number | null;
  epic_app_name: string | null;
  release_year: number | null;
  tags: string[];
}

function invalid(): never {
  throw new Error(
    "Choose a Friends JSON file or a JSON or CSV library export from whatGamesNext. Backups cannot be compared.",
  );
}

function readGame(raw: unknown): SharedGame {
  if (!raw || typeof raw !== "object") invalid();
  const row = raw as Record<string, unknown>;
  const { title, store, steam_appid: steam, epic_app_name: epic, release_year: year } = row;
  if (
    typeof title !== "string" ||
    !title.trim() ||
    typeof store !== "string" ||
    !Object.hasOwn(STORE_LABEL, store)
  )
    invalid();
  if (steam != null && (typeof steam !== "number" || !Number.isSafeInteger(steam) || steam <= 0))
    invalid();
  if (epic != null && (typeof epic !== "string" || !epic.trim())) invalid();
  if (year != null && (typeof year !== "number" || !Number.isInteger(year))) invalid();
  function labels(value: unknown): string[] {
    if (value == null) return [];
    if (!Array.isArray(value) || value.some((v) => typeof v !== "string")) invalid();
    return value;
  }
  return {
    title,
    store: store as Game["store"],
    steam_appid: steam ?? null,
    epic_app_name: epic ?? null,
    release_year: year ?? null,
    // An export from session 13 on carries its play modes, corrections
    // included; older files and Friends files have only tags to read them from.
    tags:
      row.play_modes != null
        ? playModes(labels(row.play_modes))
        : playModes([...labels(row.tags), ...labels(row.genres)]),
  };
}

export function parseLibrary(text: string): SharedGame[] {
  const data = text.trim();
  if (data.startsWith("{")) {
    let parsed;
    try {
      parsed = JSON.parse(data);
    } catch {
      invalid();
    }
    if (parsed.kind !== "whatgamesnext-library" || !Array.isArray(parsed.games)) invalid();
    return parsed.games.map(readGame);
  }
  const [header, ...rows] = splitCsvRecords(data);
  if (!header) invalid();
  const cols = splitCsvLine(header);
  if (
    ![
      "title",
      "store",
      "steam_appid",
      "epic_app_name",
      "hours_played",
      "tags",
      "genres",
      "release_year",
    ].every((k) => cols.includes(k)) ||
    new Set(cols).size !== cols.length
  )
    invalid();
  return rows.map((line) => {
    const cells = splitCsvLine(line);
    if (cells.length !== cols.length) invalid();
    // Undo spreadsheet formula escaping only on the text columns we read.
    const get = (key: string) => cells[cols.indexOf(key)].replace(/^'(?=[=+@\t\r-])/, "");
    const number = (key: string) => {
      const v = get(key);
      if (!v) return null;
      if (!/^\d+$/.test(v)) invalid();
      return Number(v);
    };
    return readGame({
      title: get("title"),
      store: get("store"),
      steam_appid: number("steam_appid"),
      epic_app_name: get("epic_app_name") || null,
      release_year: number("release_year"),
      tags: get("tags").split("; "),
      genres: get("genres").split("; "),
      play_modes: cols.includes("play_modes")
        ? get("play_modes").split("; ").filter(Boolean)
        : undefined,
    });
  });
}

export interface Pair {
  mine: SharedGame;
  friend: SharedGame;
}
const ids = (g: SharedGame) => [
  ...(g.steam_appid ? ["s:" + g.steam_appid] : []),
  ...(g.epic_app_name ? ["e:" + g.epic_app_name] : []),
];
const titleKey = (g: SharedGame) => "t:" + normalizeTitle(g.title);
function index(games: SharedGame[]) {
  // Null marks a duplicate. Never pick whichever version happened to appear first.
  const map = new Map<string, SharedGame | null>();
  for (const game of games) {
    for (const key of [...ids(game), titleKey(game)]) map.set(key, map.has(key) ? null : game);
  }
  return map;
}

/**
 * A game claims an ID that another game in its own file also claims. Either
 * file can be hand-edited or come from a buggy export, and then neither game
 * is trustworthy: not by that ID, not by another ID, and not by title.
 */
const sharesId = (game: SharedGame, own: ReturnType<typeof index>) =>
  ids(game).some((k) => own.get(k) === null);

function byId(game: SharedGame, other: ReturnType<typeof index>) {
  const found = new Set(
    ids(game)
      .map((k) => other.get(k))
      .filter((g) => g !== undefined),
  );
  if (!found.size) return undefined;
  return found.size === 1 ? [...found][0] : null;
}

export function compareLibraries(mine: SharedGame[], theirs: SharedGame[]) {
  const own = index(mine),
    friends = index(theirs);
  const confirmed: Pair[] = [],
    possible: Pair[] = [];
  let skipped = 0;
  for (const game of mine) {
    const exact = byId(game, friends);
    const key = titleKey(game);
    const friend = exact === undefined ? friends.get(key) : exact;
    if (friend === undefined) continue;
    // Both directions must agree, including when a dual-store row points to two games.
    if (
      !friend ||
      sharesId(game, own) ||
      sharesId(friend, friends) ||
      (game.steam_appid && friend.steam_appid && game.steam_appid !== friend.steam_appid) ||
      (game.epic_app_name && friend.epic_app_name && game.epic_app_name !== friend.epic_app_name)
    ) {
      skipped++;
      continue;
    }
    const reverse = byId(friend, own);
    if (exact && reverse === game) confirmed.push({ mine: game, friend });
    else if (
      !exact &&
      reverse === undefined &&
      own.get(key) === game &&
      !(game.release_year && friend.release_year && game.release_year !== friend.release_year)
    ) {
      possible.push({ mine: game, friend });
    } else skipped++;
  }
  return { confirmed, possible, skipped };
}
