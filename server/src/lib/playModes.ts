// Pure helpers shared by the recommendation mood, the export and the browser.
// Steam and IGDB use different names for the same play modes.
const cooperative = new Set([
  "co-op",
  "coop",
  "co-operative",
  "cooperative",
  "online co-op",
  "local co-op",
  "lan co-op",
  "shared/split screen co-op",
]);
const multiplayer = new Set([
  ...cooperative,
  "multiplayer",
  "multi-player",
  "local multiplayer",
  "online multiplayer",
  "online pvp",
  "lan pvp",
  "pvp",
  "shared/split screen pvp",
  "shared/split screen",
  "split screen",
  "party",
  "mmo",
  // IGDB's game mode spells it out, and Steam's genre is the long form too.
  "massively multiplayer online (mmo)",
  "massively multiplayer",
  "battle royale",
]);

/**
 * Where you play together, only when a label says so outright. Steam's
 * categories ("Online Co-op", "Shared/Split Screen Co-op") and its user tags
 * ("Local Co-Op", "Split Screen") carry this for many games; plain "Co-op",
 * "Multiplayer" and IGDB's "Co-operative" don't, and stay unsplit. Nothing is
 * ever read from the platform: a Wii game can be online, a PC game couch-only.
 *
 * LAN is neither. It needs a machine and usually a copy each, which is closer
 * to online for "who has to own it" (session 15) but isn't online either, so
 * it stays with plain Co-op and Multiplayer rather than being guessed into one.
 * MMOs are online by definition, so that's the label saying so, not a guess.
 */
const online = new Set([
  "online co-op",
  "online multiplayer",
  "online pvp",
  "mmo",
  "massively multiplayer online (mmo)",
  "massively multiplayer",
]);
const local = new Set([
  "local co-op",
  "shared/split screen co-op",
  "local multiplayer",
  "shared/split screen pvp",
  "shared/split screen",
  // IGDB's game mode and Steam's tag. Split screen alone says local, not co-op.
  "split screen",
]);

const key = (label: string) => label.trim().toLowerCase();
export function isCoop(label: string) {
  return cooperative.has(key(label));
}
export function isMultiplayer(label: string) {
  return multiplayer.has(key(label));
}
export function isOnline(label: string) {
  return online.has(key(label));
}
export function isLocal(label: string) {
  return local.has(key(label));
}
/** Co-op you can play online: "Online Co-op", never generic co-op plus some online label. */
export function isOnlineCoop(label: string) {
  return isCoop(label) && isOnline(label);
}
/** Co-op on one screen or console: Steam's "Shared/Split Screen Co-op" or "Local Co-Op". */
export function isLocalCoop(label: string) {
  return isCoop(label) && isLocal(label);
}
export function playModes(labels: string[]) {
  return [...new Set(labels.filter(isMultiplayer))];
}

/** Which ways a game's labels say you can play co-op. */
export type CoopWay = "online" | "local";
export function coopWays(labels: string[]): CoopWay[] {
  return [
    ...(labels.some(isOnlineCoop) ? (["online"] as const) : []),
    ...(labels.some(isLocalCoop) ? (["local"] as const) : []),
  ];
}
