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
export function isCoop(label: string) {
  return cooperative.has(label.trim().toLowerCase());
}
export function isMultiplayer(label: string) {
  return multiplayer.has(label.trim().toLowerCase());
}
export function playModes(labels: string[]) {
  return [...new Set(labels.filter(isMultiplayer))];
}
