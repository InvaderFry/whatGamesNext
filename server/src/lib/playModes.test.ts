import { describe, expect, it } from "vitest";
import { coopWays, isLocalCoop, isOnlineCoop, playModes } from "./playModes.js";

describe("online and local co-op", () => {
  it("reads Steam's categories and tags, in any capitalisation", () => {
    expect(isOnlineCoop("Online Co-op")).toBe(true);
    expect(isOnlineCoop("Online Co-Op")).toBe(true);
    expect(isLocalCoop("Shared/Split Screen Co-op")).toBe(true);
    expect(isLocalCoop(" local co-op ")).toBe(true);
  });

  it("keeps generic co-op, LAN and versus labels out of both", () => {
    for (const label of ["Co-op", "Co-operative", "LAN Co-op", "Online PvP", "Split Screen"]) {
      expect(coopWays([label]), label).toEqual([]);
    }
  });

  it("lists both ways when a game has both, online first", () => {
    expect(coopWays(["Shared/Split Screen Co-op", "Online Co-op"])).toEqual(["online", "local"]);
  });

  it("still counts every split label as multiplayer", () => {
    expect(playModes(["Online Co-op", "Local Co-op", "Split Screen", "Puzzle"])).toEqual([
      "Online Co-op",
      "Local Co-op",
      "Split Screen",
    ]);
  });
});
