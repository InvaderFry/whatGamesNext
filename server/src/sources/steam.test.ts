import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fetchReviewSummary, fetchStoreDetails, parseSteamDate } from "./steam.js";
import { EMPTY_FAMILIARITY, fitsMood } from "../lib/mood.js";
import type { GameRow } from "../db.js";

let fetchMock: ReturnType<typeof vi.fn>;

beforeEach(() => {
  fetchMock = vi.fn();
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status });
}

// Trimmed from a real appdetails response for Portal 2.
const PORTAL_2 = {
  "620": {
    success: true,
    data: {
      type: "game",
      name: "Portal 2",
      metacritic: { score: 95, url: "https://www.metacritic.com/game/pc/portal-2" },
      genres: [
        { id: "1", description: "Action" },
        { id: "25", description: "Adventure" },
        { id: "37", description: "Free to Play" },
      ],
      categories: [
        { id: 2, description: "Single-player" },
        { id: 9, description: "Co-op" },
        { id: 22, description: "Steam Achievements" },
        { id: 29, description: "Steam Trading Cards" },
      ],
      release_date: { coming_soon: false, date: "Apr 18, 2011" },
    },
  },
};

describe("fetchStoreDetails", () => {
  it("keeps Metacritic, real genres and play modes", async () => {
    fetchMock.mockResolvedValue(json(PORTAL_2));
    expect(await fetchStoreDetails(620)).toEqual({
      metacritic: 95,
      genres: ["Action", "Adventure"],
      tags: ["Single-player", "Co-op"],
      releaseDate: "2011-04-18",
    });
    expect(String(fetchMock.mock.calls[0][0])).toContain("appids=620");
  });

  it("keeps every category the play-mode filters read, through to On one screen", async () => {
    // A couch game whose only local label is Steam's generic split-screen category.
    fetchMock.mockResolvedValue(
      json({
        "1": {
          success: true,
          data: {
            categories: [
              { id: 2, description: "Single-player" },
              { id: 24, description: "Shared/Split Screen" },
              { id: 47, description: "LAN PvP" },
              { id: 41, description: "Remote Play on TV" },
            ],
          },
        },
      }),
    );
    const details = await fetchStoreDetails(1);
    expect(details?.tags).toEqual(["Single-player", "Shared/Split Screen", "LAN PvP"]);
    const game = { genres: "[]", tags: JSON.stringify(details!.tags) } as GameRow;
    const ctx = { rating: null, familiarity: EMPTY_FAMILIARITY };
    expect(fitsMood(game, "friends-local", ctx)).toBe(true);
    expect(fitsMood(game, "friends-online", ctx)).toBe(false);
  });

  it("returns null for an app Steam won't describe", async () => {
    fetchMock.mockResolvedValue(json({ "999": { success: false } }));
    expect(await fetchStoreDetails(999)).toBeNull();
  });

  it("throws when rate limited, rather than reporting no data", async () => {
    fetchMock.mockResolvedValue(json(null, 429));
    await expect(fetchStoreDetails(620)).rejects.toThrow("Steam store details 429");
  });
});

describe("fetchReviewSummary", () => {
  it("reports no reviews for an app that has none", async () => {
    fetchMock.mockResolvedValue(json({ query_summary: { total_reviews: 0 } }));
    expect(await fetchReviewSummary(620)).toEqual({ reviewPct: null, reviewCount: null });
  });

  it("throws on a server error, rather than reporting no reviews", async () => {
    fetchMock.mockResolvedValue(json(null, 503));
    await expect(fetchReviewSummary(620)).rejects.toThrow("Steam reviews 503");
  });
});

describe("parseSteamDate", () => {
  it("parses Steam's English date format", () => {
    expect(parseSteamDate("Apr 18, 2011")).toBe("2011-04-18");
  });

  it("returns null for dates that aren't dates", () => {
    expect(parseSteamDate("Coming soon")).toBeNull();
    expect(parseSteamDate(undefined)).toBeNull();
  });
});

vi.mock("../lib/settings.js", () => ({
  getSetting: (k: string) => (k === "steam_id" ? "123" : "test-key"),
}));

it("reads the recent Steam list in one call and tolerates private profiles", async () => {
  const { fetchRecentlyPlayed } = await import("./steam.js");
  fetchMock.mockResolvedValueOnce(
    json({ response: { games: [{ appid: 620, playtime_2weeks: 10 }, { appid: 570 }] } }),
  );
  expect(await fetchRecentlyPlayed()).toEqual([620, 570]);
  expect(fetchMock).toHaveBeenCalledTimes(1);
  const url = fetchMock.mock.calls[0][0] as URL;
  expect(url.pathname).toBe("/IPlayerService/GetRecentlyPlayedGames/v1/");
  expect(url.searchParams.get("steamid")).toBe("123");
  fetchMock.mockResolvedValueOnce(json({}, 403));
  expect(await fetchRecentlyPlayed()).toEqual([]);
});
