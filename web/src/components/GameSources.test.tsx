import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import GameCard from "./GameCard";
import { ago, describeSource } from "./GameSources";
import { api, type GameSources, type MetadataField, type SourceEntry } from "../api";
import { makeGame } from "../test-utils";

vi.mock("../api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../api")>();
  return {
    ...actual,
    api: { ...actual.api, gameSources: vi.fn(), refreshGame: vi.fn() },
  };
});

const gameSources = vi.mocked(api.gameSources);
const refreshGame = vi.mocked(api.refreshGame);

// The panel words ages against the real clock, so the fixtures are relative to it.
const NOW = Date.now();
const DAYS = (n: number) => new Date(NOW - n * 86_400_000).toISOString();

function entry(over: Partial<SourceEntry>): SourceEntry {
  return {
    source: "igdb",
    answered_at: DAYS(1),
    matched_by: null,
    matched_name: null,
    match_similarity: null,
    ...over,
  };
}

const FIELDS: MetadataField[] = [
  "igdb_critic",
  "igdb_user",
  "metacritic",
  "steam_reviews",
  "rawg_rating",
  "hltb_main",
  "hltb_extra",
  "hltb_completionist",
  "release_date",
  "cover",
  "genres",
  "tags",
  "play_modes",
];

function sources(over: Partial<GameSources>): GameSources {
  const out = {} as GameSources;
  for (const f of FIELDS) out[f] = over[f] ?? { has_value: false, sources: [] };
  return out;
}

beforeEach(() => {
  gameSources.mockReset();
  refreshGame.mockReset();
});

describe("describing a source", () => {
  it("says how long ago, in words", () => {
    expect(ago(DAYS(0), NOW)).toBe("today");
    expect(ago(DAYS(1), NOW)).toBe("yesterday");
    expect(ago(DAYS(21), NOW)).toBe("3 weeks ago");
    expect(ago(DAYS(92), NOW)).toBe("3 months ago");
  });

  it("names the source, its age and how it found the game", () => {
    expect(
      describeSource(entry({ source: "hltb", answered_at: DAYS(21), matched_by: "title" }), NOW),
    ).toBe("HowLongToBeat, 3 weeks ago, matched by title");
    expect(describeSource(entry({ source: "steam", matched_by: "steam_appid" }), NOW)).toBe(
      "Steam, yesterday, by Steam id",
    );
  });

  it("shows how close a title match was when it wasn't exact", () => {
    expect(
      describeSource(
        entry({ matched_by: "title", matched_name: "Hades II", match_similarity: 0.83 }),
        NOW,
      ),
    ).toBe("IGDB, yesterday, matched by title to “Hades II” (83% alike)");
  });

  it("says source unknown for data stored before tracking", () => {
    expect(describeSource(entry({ source: "unknown", answered_at: null }), NOW)).toBe(
      "source unknown",
    );
  });
});

describe("the card's Sources panel", () => {
  it("opens from the card and lists each value with where it came from", async () => {
    const user = userEvent.setup();
    gameSources.mockResolvedValue({
      game: makeGame(),
      fields: sources({
        metacritic: { has_value: true, sources: [entry({ source: "steam" })] },
        hltb_main: { has_value: true, sources: [entry({ source: "hltb" })] },
        // Kept from an older answer, so it keeps its own date.
        hltb_completionist: {
          has_value: true,
          sources: [entry({ source: "unknown", answered_at: null })],
        },
        genres: {
          has_value: true,
          sources: [entry({ source: "igdb" }), entry({ source: "steam" })],
        },
      }),
    });
    render(<GameCard game={makeGame()} />);

    await user.click(screen.getByRole("button", { name: "Where Hades's data comes from" }));

    await screen.findByText("Metacritic");
    const panel = screen.getByRole("region", { name: "Sources for Hades" });
    expect(panel).toHaveTextContent("Metacritic93Steam, yesterday");
    expect(panel).toHaveTextContent("Main story21hHowLongToBeat, yesterday");
    expect(panel).toHaveTextContent("Completionist96hsource unknown");
    expect(panel).toHaveTextContent("GenresAction, RoguelikeIGDB, yesterday + Steam, yesterday");
    // Fields with no value aren't listed.
    expect(panel).not.toHaveTextContent("Release date");
  });

  it("refreshes one game and says which sources answered and which didn't", async () => {
    const user = userEvent.setup();
    const onChanged = vi.fn();
    gameSources.mockResolvedValue({ game: makeGame(), fields: sources({}) });
    refreshGame.mockResolvedValue({
      game: makeGame({ hltb_main: 22 }),
      outcome: {
        finished: false,
        answered: ["hltb"],
        failed: [{ source: "igdb", message: "IGDB API error 429" }],
      },
      fields: sources({ hltb_main: { has_value: true, sources: [entry({ source: "hltb" })] } }),
    });
    render(<GameCard game={makeGame()} onChanged={onChanged} />);
    await user.click(screen.getByRole("button", { name: "Where Hades's data comes from" }));

    await user.click(
      await screen.findByRole("button", { name: "Refresh Hades from every source" }),
    );

    expect(refreshGame).toHaveBeenCalledWith(1);
    expect(await screen.findByRole("status")).toHaveTextContent(
      "Answered: HowLongToBeat. IGDB didn't answer (IGDB API error 429).",
    );
    expect(screen.getByRole("region", { name: "Sources for Hades" })).toHaveTextContent(
      "Main story22h",
    );
    // The card shows the refreshed game too.
    expect(screen.getByText("⏱ 22h main")).toBeInTheDocument();
    expect(onChanged).toHaveBeenCalled();
  });

  it("shows the server's current values with their sources, not the card's older copy", async () => {
    const user = userEvent.setup();
    // Enrichment replaced the score after the card loaded.
    gameSources.mockResolvedValue({
      game: makeGame({ metacritic: 88, effective_rating: 88 }),
      fields: sources({ metacritic: { has_value: true, sources: [entry({ source: "steam" })] } }),
    });
    render(<GameCard game={makeGame()} />);
    await user.click(screen.getByRole("button", { name: "Where Hades's data comes from" }));

    await screen.findByText("Metacritic");
    expect(screen.getByRole("region", { name: "Sources for Hades" })).toHaveTextContent(
      "Metacritic88Steam, yesterday",
    );
    // The card catches up as well, so its badge doesn't contradict the panel.
    expect(screen.getByText("★ 88")).toBeInTheDocument();
  });
});
