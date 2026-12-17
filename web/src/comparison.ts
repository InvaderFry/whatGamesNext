// These parsers have no database or network dependencies. The friend's file
// stays in this tab, and only the fields used by the comparison survive parsing.
import { splitCsvLine, splitCsvRecords } from "../../server/src/lib/import";
import { normalizeTitle } from "../../server/src/lib/match";
import { coopWays, playModes, type CoopWay } from "../../server/src/lib/playModes";
import { STORE_LABEL, type Game } from "./api";

export interface SharedGame {
  title: string;
  store: Game["store"];
  steam_appid: number | null;
  epic_app_name: string | null;
  release_year: number | null;
  tags: string[];
  /** Ways the game plays co-op that a label says outright; plain "Co-op" is neither. */
  coop: CoopWay[];
}

/** What a sender's `coop` way reads as when none of its labels are ones this app knows. */
const SENT_LABEL: Record<CoopWay, string> = { online: "Online Co-op", local: "Local Co-op" };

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
  // An export from session 13 on carries its play modes, corrections
  // included; older files and Friends files have only tags to read them from.
  const tags =
    row.play_modes != null
      ? playModes(labels(row.play_modes))
      : playModes([...labels(row.tags), ...labels(row.genres)]);
  // Version 2 Friends files (server/src/routes/libraryExport.ts) carry the
  // sender's split, so a reader with an older or newer label list agrees with
  // it. Older files and library exports have it read from their labels.
  if (row.coop != null) {
    const ways = labels(row.coop);
    if (ways.some((w) => w !== "online" && w !== "local")) invalid();
    // A way the sender read from a label this app doesn't know. Its standard
    // label (the ones a play-mode correction offers) goes in the tags, so the
    // badges, Co-op and Multiplayer agree with Online and Local co-op rather
    // than showing a game under one and "No multiplayer tags" beside it.
    const known = coopWays(tags);
    for (const way of ways) {
      if (!known.includes(way as CoopWay)) tags.push(SENT_LABEL[way as CoopWay]);
    }
  }
  const coop = coopWays(tags);
  return {
    title,
    store: store as Game["store"],
    steam_appid: steam ?? null,
    epic_app_name: epic ?? null,
    release_year: year ?? null,
    tags,
    coop,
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

/**
 * A game of yours that looked like one in the friend's file but couldn't be
 * matched safely. `candidates` are the friend's games it could have been.
 * Games that are simply in one library and not the other never appear here.
 */
export interface Skipped {
  mine: SharedGame;
  reason: string;
  candidates: SharedGame[];
}

const ids = (g: SharedGame) => [
  ...(g.steam_appid ? ["s:" + g.steam_appid] : []),
  ...(g.epic_app_name ? ["e:" + g.epic_app_name] : []),
];
const titleKey = (g: SharedGame) => "t:" + normalizeTitle(g.title);
function index(games: SharedGame[]) {
  // Every game under each of its keys. More than one under a key marks a
  // duplicate: never pick whichever version happened to appear first.
  const map = new Map<string, SharedGame[]>();
  for (const game of games) {
    for (const key of [...ids(game), titleKey(game)]) map.set(key, [...(map.get(key) ?? []), game]);
  }
  return map;
}
type Index = ReturnType<typeof index>;
const only = (found: SharedGame[] | undefined) =>
  !found ? undefined : found.length === 1 ? found[0] : null;

/**
 * Another game in its own file claims one of this game's IDs. Either file can
 * be hand-edited or come from a buggy export, and then neither game is
 * trustworthy: not by that ID, not by another ID, and not by title.
 */
const sharedId = (game: SharedGame, own: Index) =>
  ids(game).find((k) => (own.get(k)?.length ?? 0) > 1);

/** The distinct games another file has under this game's IDs. */
function byIdAll(game: SharedGame, other: Index) {
  return [...new Set(ids(game).flatMap((k) => other.get(k) ?? []))];
}
function byId(game: SharedGame, other: Index) {
  const found = byIdAll(game, other);
  if (!found.length) return undefined;
  return found.length === 1 ? found[0] : null;
}

const idLabel = (key: string) =>
  key.startsWith("s:") ? `Steam app ${key.slice(2)}` : `Epic ID ${key.slice(2)}`;

/** Store IDs both games carry and disagree on, as a sentence; empty when they agree. */
function idConflict(a: SharedGame, b: SharedGame) {
  if (a.steam_appid && b.steam_appid && a.steam_appid !== b.steam_appid)
    return `Steam app ${a.steam_appid} here, ${b.steam_appid} in your friend’s file`;
  if (a.epic_app_name && b.epic_app_name && a.epic_app_name !== b.epic_app_name)
    return `Epic ID ${a.epic_app_name} here, ${b.epic_app_name} in your friend’s file`;
  return "";
}

export function compareLibraries(mine: SharedGame[], theirs: SharedGame[]) {
  const own = index(mine),
    friends = index(theirs);
  const confirmed: Pair[] = [],
    possible: Pair[] = [];
  const skipped: Skipped[] = [];
  const skip = (game: SharedGame, reason: string, candidates: SharedGame[]) =>
    skipped.push({ mine: game, reason, candidates });
  for (const game of mine) {
    const key = titleKey(game);
    const viaIds = byIdAll(game, friends);
    const viaTitle = friends.get(key) ?? [];
    if (!viaIds.length && !viaTitle.length) continue;
    const exact = byId(game, friends);
    if (exact === null) {
      skip(game, "Its store IDs point to more than one game in your friend’s file.", viaIds);
      continue;
    }
    if (exact === undefined && viaTitle.length > 1) {
      skip(game, "Your friend has more than one game with this title.", viaTitle);
      continue;
    }
    const friend = (exact ?? viaTitle[0])!;
    // Both directions must agree, including when a dual-store row points to two games.
    const mineShared = sharedId(game, own);
    if (mineShared) {
      skip(game, `Another game in your library also has ${idLabel(mineShared)}.`, [friend]);
      continue;
    }
    const theirsShared = sharedId(friend, friends);
    if (theirsShared) {
      skip(
        game,
        `Another game in your friend’s file also has ${idLabel(theirsShared)}.`,
        friends.get(theirsShared)!,
      );
      continue;
    }
    const conflict = idConflict(game, friend);
    if (conflict) {
      skip(game, `Store IDs disagree: ${conflict}.`, [friend]);
      continue;
    }
    const reverse = byId(friend, own);
    if (exact) {
      if (reverse === game) confirmed.push({ mine: game, friend });
      // Their copy's other ID belongs to a different game of yours.
      else
        skip(game, "Your friend’s copy has a store ID that belongs to another of your games.", [
          friend,
        ]);
      continue;
    }
    if (reverse !== undefined) {
      skip(
        game,
        `Your friend’s game with this title matches ${
          reverse ? `“${reverse.title}”` : "another of your games"
        } by store ID.`,
        [friend],
      );
    } else if (only(own.get(key)) !== game) {
      skip(game, "You have more than one game with this title.", [friend]);
    } else if (
      game.release_year &&
      friend.release_year &&
      game.release_year !== friend.release_year
    ) {
      skip(
        game,
        `Release years differ: ${game.release_year} here, ${friend.release_year} in your friend’s file.`,
        [friend],
      );
    } else possible.push({ mine: game, friend });
  }
  return { confirmed, possible, skipped };
}
