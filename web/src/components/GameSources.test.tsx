import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import GameCard from "./GameCard";
import { ago, describeSource } from "./GameSources";
import {
  api,
  type GameSources,
  type MetadataField,
  type ProviderValues,
  type SourceEntry,
} from "../api";
import { makeGame } from "../test-utils";

vi.mock("../api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../api")>();
  return {
    ...actual,
    api: { ...actual.api, gameSources: vi.fn(), refreshGame: vi.fn(), setOverrides: vi.fn() },
  };
});

const gameSources = vi.mocked(api.gameSources);
const refreshGame = vi.mocked(api.refreshGame);
const setOverrides = vi.mocked(api.setOverrides);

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

const NO_PROVIDER: ProviderValues = {
  hltb_main: null,
  hltb_extra: null,
  hltb_completionist: null,
  release_date: null,
  genres: [],
  tags: [],
  play_modes: [],
};

function sources(over: Partial<GameSources>): GameSources {
  const out = {} as GameSources;
  for (const f of FIELDS) out[f] = over[f] ?? { has_value: false, sources: [] };
  return out;
}

beforeEach(() => {
  gameSources.mockReset();
  refreshGame.mockReset();
  setOverrides.mockReset();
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
      provider: {
        ...NO_PROVIDER,
        hltb_main: 21,
        hltb_completionist: 96,
        genres: ["Action", "Roguelike"],
      },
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
    // Fetched fields with no value aren't listed; ones you can correct are,
    // so a missing length or date can be filled in.
    expect(panel).not.toHaveTextContent("Cover");
    expect(panel).not.toHaveTextContent("IGDB critics");
    expect(panel).toHaveTextContent("Release datenothing fetched");
  });

  it("refreshes one game and says which sources answered and which didn't", async () => {
    const user = userEvent.setup();
    const onChanged = vi.fn();
    gameSources.mockResolvedValue({ game: makeGame(), provider: NO_PROVIDER, fields: sources({}) });
    refreshGame.mockResolvedValue({
      game: makeGame({ hltb_main: 22 }),
      provider: { ...NO_PROVIDER, hltb_main: 22 },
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
      provider: NO_PROVIDER,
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

describe("correcting a fact", () => {
  const tagged = sources({
    tags: { has_value: true, sources: [entry({ source: "steam" })] },
    play_modes: { has_value: true, sources: [entry({ source: "steam" })] },
  });
  const provider = { ...NO_PROVIDER, tags: ["Action", "Co-op"], play_modes: ["Co-op"] };

  async function openPanel(
    game = makeGame({ tags: ["Action", "Co-op"], play_modes: ["Co-op"] }),
    providerValues: ProviderValues = provider,
  ) {
    const user = userEvent.setup();
    gameSources.mockResolvedValue({ game, provider: providerValues, fields: tagged });
    const onChanged = vi.fn();
    render(<GameCard game={game} onChanged={onChanged} />);
    await user.click(screen.getByRole("button", { name: "Where Hades's data comes from" }));
    await screen.findByText("Tags");
    return { user, onChanged };
  }

  it("saves a corrected tag list and shows it above what the sources say", async () => {
    const { user, onChanged } = await openPanel();
    setOverrides.mockResolvedValue({
      game: makeGame({
        tags: ["Action", "Online Co-op"],
        overrides: { tags: ["Action", "Online Co-op"] },
      }),
      provider,
      fields: tagged,
    });

    await user.click(screen.getByRole("button", { name: "Correct Tags for Hades" }));
    const box = screen.getByRole("textbox", { name: "Tags for Hades" });
    expect(box).toHaveValue("Action, Co-op");
    await user.clear(box);
    await user.type(box, "Action, Online Co-op, ");
    await user.click(screen.getByRole("button", { name: "Save" }));

    expect(setOverrides).toHaveBeenCalledWith(1, { tags: ["Action", "Online Co-op"] });
    const panel = screen.getByRole("region", { name: "Sources for Hades" });
    expect(panel).toHaveTextContent(
      "TagsAction, Online Co-op · your correctionSources say: Action, Co-op — Steam, yesterday",
    );
    expect(onChanged).toHaveBeenCalled();
  });

  it("clears a correction and shows the provider value it falls back to", async () => {
    const { user } = await openPanel(makeGame({ hltb_main: 30, overrides: { hltb_main: 30 } }));
    // The provider value is whatever the latest refresh stored, not the one
    // from when the correction was made: the server answers with it.
    setOverrides.mockResolvedValue({
      game: makeGame({ hltb_main: 24 }),
      provider: { ...provider, hltb_main: 24 },
      fields: { ...tagged, hltb_main: { has_value: true, sources: [entry({ source: "hltb" })] } },
    });

    await user.click(
      screen.getByRole("button", { name: "Clear your correction to Main story for Hades" }),
    );

    expect(setOverrides).toHaveBeenCalledWith(1, { hltb_main: null });
    const panel = screen.getByRole("region", { name: "Sources for Hades" });
    expect(panel).toHaveTextContent("Main story24hHowLongToBeat, yesterday");
    expect(panel).not.toHaveTextContent("your correction");
    expect(screen.getByText("⏱ 24h main")).toBeInTheDocument();
  });

  it("says when corrected tags, not a play-mode correction, decide the play modes", async () => {
    await openPanel(
      makeGame({ play_modes: ["Online Co-op"], overrides: { tags: ["Online Co-op"] } }),
      { ...provider, play_modes: [] },
    );
    expect(screen.getByRole("region", { name: "Sources for Hades" })).toHaveTextContent(
      "Play modesOnline Co-op · from your corrected tagsSources say:",
    );
  });

  it("corrects play modes with checkboxes, keeping the ones the game already has", async () => {
    const { user } = await openPanel();
    setOverrides.mockResolvedValue({ game: makeGame(), provider, fields: tagged });

    await user.click(screen.getByRole("button", { name: "Correct Play modes for Hades" }));
    expect(screen.getByRole("checkbox", { name: "Co-op" })).toBeChecked();
    await user.click(screen.getByRole("checkbox", { name: "Co-op" }));
    await user.click(screen.getByRole("checkbox", { name: "Local Co-op" }));
    await user.click(screen.getByRole("button", { name: "Save" }));

    expect(setOverrides).toHaveBeenCalledWith(1, { play_modes: ["Local Co-op"] });
  });

  it("opens a length prefilled with what the sources say, and saves it as a number", async () => {
    const { user } = await openPanel(undefined, { ...provider, hltb_main: 21 });
    setOverrides.mockResolvedValue({ game: makeGame(), provider, fields: tagged });

    await user.click(screen.getByRole("button", { name: "Correct Main story for Hades" }));
    const box = screen.getByRole("spinbutton", { name: "Main story for Hades" });
    expect(box).toHaveValue(21);
    await user.clear(box);
    await user.type(box, "26.5");
    await user.click(screen.getByRole("button", { name: "Save" }));

    expect(setOverrides).toHaveBeenCalledWith(1, { hltb_main: 26.5 });
  });

  it("shows the server's reason when a correction is refused", async () => {
    const { user } = await openPanel();
    setOverrides.mockRejectedValue(
      new Error("hltb_main must be a number of hours from 0.1 and up to 1000"),
    );

    await user.click(screen.getByRole("button", { name: "Correct Main story for Hades" }));
    await user.type(screen.getByRole("spinbutton", { name: "Main story for Hades" }), "5");
    await user.click(screen.getByRole("button", { name: "Save" }));

    expect(
      await screen.findByText("hltb_main must be a number of hours from 0.1 and up to 1000"),
    ).toBeVisible();
    // Still open, so the value can be fixed rather than typed again.
    expect(screen.getByRole("spinbutton", { name: "Main story for Hades" })).toBeInTheDocument();
  });
});
