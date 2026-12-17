// Play together (session 15): what you and a friend could play, worked out in
// this tab from a loaded comparison. Nothing here talks to the server.
import { isLocal, isOnline, playModes } from "../../server/src/lib/playModes";
import type { TogetherCandidate } from "./api";
import type { compareLibraries, Pair, SharedGame } from "./comparison";

export interface TogetherEntry {
  rec: TogetherCandidate;
  /** Play modes to show: for a confirmed match, both files' labels together. */
  tags: string[];
  /** The friend's copy, for the online list. */
  friend?: SharedGame;
  /** Matched by title alone (session 9's possible matches): check the edition first. */
  tentative: boolean;
}

/** The same game in your Friends export and in the ranked candidates. */
const identity = (g: {
  title: string;
  store: string;
  steam_appid: number | null;
  epic_app_name: string | null;
}) => JSON.stringify([g.store, g.steam_appid, g.epic_app_name, g.title]);

/**
 * The two lists, each in the server's ranking order.
 *
 * - **Online** needs a copy each, so it's the games you both own whose labels
 *   say they play online (co-op or versus). Matching is session 9's: confirmed
 *   by store ID, or tentative by title, and anything it skipped as ambiguous
 *   stays out. Shelf discs never qualify: a friend's file has none, and a disc
 *   you borrowed isn't a copy of your own to play online with.
 * - **Local** needs one copy, yours, so the friend's file doesn't matter:
 *   your own games and every shelf disc whose labels say one screen. LAN isn't
 *   local here (playModes.ts): it needs a machine each.
 *
 * Plain "Co-op" or "Multiplayer" says neither, and isn't guessed into one.
 */
export function playTogether(
  candidates: TogetherCandidate[],
  comparison: ReturnType<typeof compareLibraries>,
) {
  const pairs = new Map<string, { pair: Pair; tentative: boolean } | null>();
  const add = (pair: Pair, tentative: boolean) => {
    const key = identity(pair.mine);
    // Two of your games that look the same from outside: don't pick one.
    pairs.set(key, pairs.has(key) ? null : { pair, tentative });
  };
  for (const pair of comparison.confirmed) add(pair, false);
  for (const pair of comparison.possible) add(pair, true);

  const online: TogetherEntry[] = [];
  const local: TogetherEntry[] = [];
  for (const rec of candidates) {
    const g = rec.game;
    if (g.play_modes.some(isLocal)) local.push({ rec, tags: g.play_modes, tentative: false });
    if (g.ownership !== "owned") continue;
    const match = pairs.get(identity(g));
    if (!match) continue;
    const { pair, tentative } = match;
    // A title resemblance isn't evidence enough to borrow the other copy's
    // labels, and your own correction of this game's play modes outranks them.
    const tags =
      tentative || g.play_modes_corrected
        ? g.play_modes
        : playModes([...g.play_modes, ...pair.friend.tags]);
    if (tags.some(isOnline)) online.push({ rec, tags, friend: pair.friend, tentative });
  }
  return { online, local };
}
