import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import ShelfIgdbFill, { starsLabel } from "./ShelfIgdbFill";
import { api, ApiError, type ShelfFillPlan } from "../api";

vi.mock("../api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../api")>();
  return {
    ...actual,
    api: {
      ...actual.api,
      fetchShelfCatalogue: vi.fn(),
      previewShelfFill: vi.fn(),
      applyShelfFill: vi.fn(),
    },
  };
});

const fetchCatalogue = vi.mocked(api.fetchShelfCatalogue);
const previewFill = vi.mocked(api.previewShelfFill);
const applyFill = vi.mocked(api.applyShelfFill);

const PLAN: ShelfFillPlan = {
  minRating: 60,
  includeUnrated: false,
  add: [
    { igdbId: 1077, platform: "wii", title: "Super Mario Galaxy", rating: 97 },
    { igdbId: 1078, platform: "wii", title: "Excite Truck", rating: 79 },
  ],
  unrated: 0,
  worldwideOnly: 1,
  remove: [],
  keptDespiteCutoff: [],
  alreadyOnShelf: 3,
  ownedOnPc: [
    {
      title: "Resident Evil 4",
      owned: "Resident Evil 4",
      igdbId: 974,
      platform: "gamecube",
      key: "gamecube:974",
    },
  ],
  previouslyRemoved: [],
  unratedLeftOut: [
    { igdbId: 20005, platform: "wii", title: "Cocoto Kart Racer", rating: null, key: "wii:20005" },
  ],
  belowCutoff: 5,
  needsReview: [
    {
      igdbId: 20007,
      platform: "gamecube",
      title: "Cubivore",
      reason: "IGDB has no release date for this console",
    },
  ],
  excluded: [
    { reason: "WiiWare (a download, not a disc)", count: 40 },
    { reason: "not a game of its own (dlc)", count: 12 },
  ],
  fingerprint: "abc",
};

const SUMMARY = { borrowable: 3, borrowed: 0, removed: 0, removedGames: [] };

beforeEach(() => {
  fetchCatalogue.mockReset();
  previewFill.mockReset();
  applyFill.mockReset();
  fetchCatalogue.mockResolvedValue({ fetchId: "f1", fetchedAt: "now", plan: PLAN });
});

const row = (name: string) => screen.getByRole("rowheader", { name }).closest("tr")!;

describe("ShelfIgdbFill", () => {
  it("labels the cutoff in half stars", () => {
    expect(starsLabel(60)).toBe("3★");
    expect(starsLabel(70)).toBe("3½★");
    expect(starsLabel(20)).toBe("1★");
  });

  it("points to pasting when IGDB isn't set up", () => {
    render(<ShelfIgdbFill configured={false} onApplied={vi.fn()} />);
    expect(screen.getByText(/paste titles below/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Fetch from IGDB" })).toBeNull();
  });

  it("fetches at three stars and previews the counts before anything changes", async () => {
    const user = userEvent.setup();
    render(<ShelfIgdbFill configured onApplied={vi.fn()} />);
    expect(screen.getByLabelText("Minimum rating")).toHaveValue("60");
    await user.click(screen.getByRole("button", { name: "Fetch from IGDB" }));

    expect(fetchCatalogue).toHaveBeenCalledWith(60, false);
    expect(within(row("Will be added")).getByText("2")).toBeInTheDocument();
    expect(within(row("Will be added")).getByText("1 dated worldwide only")).toBeInTheDocument();
    expect(within(row("Unrated, left out")).getByText("1")).toBeInTheDocument();
    expect(within(row("Already on the shelf")).getByText("3")).toBeInTheDocument();
    expect(within(row("Below the cutoff")).getByText("5")).toBeInTheDocument();
    expect(screen.getByText(/Super Mario Galaxy \(Wii\)/)).toBeInTheDocument();
    expect(screen.getByText(/Cubivore \(GameCube\)/)).toBeInTheDocument();
    expect(applyFill).not.toHaveBeenCalled();
  });

  it("re-plans a new cutoff from the same fetch", async () => {
    previewFill.mockResolvedValue({
      ...PLAN,
      minRating: 80,
      add: [],
      unrated: 0,
      worldwideOnly: 0,
    });
    const user = userEvent.setup();
    render(<ShelfIgdbFill configured onApplied={vi.fn()} />);
    await user.click(screen.getByRole("button", { name: "Fetch from IGDB" }));
    await user.selectOptions(screen.getByLabelText("Minimum rating"), "80");

    expect(previewFill).toHaveBeenCalledWith("f1", 80, false);
    expect(fetchCatalogue).toHaveBeenCalledTimes(1);
    expect(within(row("Will be added")).getByText("0")).toBeInTheDocument();
  });

  it("applies with the console versions you chose to keep", async () => {
    applyFill.mockResolvedValue({
      ...SUMMARY,
      added: 3,
      removed: 0,
      keptAlongsidePc: 1,
      keptUnrated: 0,
    });
    const onApplied = vi.fn();
    const user = userEvent.setup();
    render(<ShelfIgdbFill configured onApplied={onApplied} />);
    await user.click(screen.getByRole("button", { name: "Fetch from IGDB" }));
    await user.click(screen.getByLabelText("Keep the GameCube version of Resident Evil 4"));
    await user.click(screen.getByRole("button", { name: "Apply" }));

    expect(applyFill).toHaveBeenCalledWith("f1", PLAN, ["gamecube:974"]);
    expect(onApplied).toHaveBeenCalledWith(expect.objectContaining({ added: 3 }));
    expect(screen.getByRole("status")).toHaveTextContent("Added 3 games to the shelf.");
  });

  it("leaves unrated games out by default, and adds the ones you tick", async () => {
    applyFill.mockResolvedValue({
      ...SUMMARY,
      added: 3,
      removed: 0,
      keptAlongsidePc: 0,
      keptUnrated: 1,
    });
    const user = userEvent.setup();
    render(<ShelfIgdbFill configured onApplied={vi.fn()} />);
    expect(screen.getByLabelText("Include unrated games")).not.toBeChecked();
    await user.click(screen.getByRole("button", { name: "Fetch from IGDB" }));
    await user.click(screen.getByText("Unrated, left out: 1 game"));
    await user.click(screen.getByLabelText("Add Cocoto Kart Racer (Wii)"));
    expect(within(row("Will be added")).getByText("3")).toBeInTheDocument();
    // Counted once: added, and no longer left out.
    expect(within(row("Unrated, left out")).getByText("0")).toBeInTheDocument();
    expect(within(row("Unrated, left out")).getByText("1 ticked to add")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Apply" }));

    expect(applyFill).toHaveBeenCalledWith("f1", PLAN, ["wii:20005"]);
  });

  it("keeps your ticks through a cutoff change and switching unrated games on and off", async () => {
    const on = {
      ...PLAN,
      includeUnrated: true,
      add: [
        ...PLAN.add,
        { igdbId: 20005, platform: "wii" as const, title: "Cocoto Kart Racer", rating: null },
      ],
      unrated: 1,
      unratedLeftOut: [],
    };
    previewFill.mockImplementation(async (_id, minRating, includeUnrated) =>
      includeUnrated ? { ...on, minRating } : { ...PLAN, minRating },
    );
    const user = userEvent.setup();
    render(<ShelfIgdbFill configured onApplied={vi.fn()} />);
    await user.click(screen.getByRole("button", { name: "Fetch from IGDB" }));
    await user.click(screen.getByText("Unrated, left out: 1 game"));
    await user.click(screen.getByLabelText("Add Cocoto Kart Racer (Wii)"));

    await user.selectOptions(screen.getByLabelText("Minimum rating"), "80");
    expect(screen.getByLabelText("Add Cocoto Kart Racer (Wii)")).toBeChecked();
    await user.click(screen.getByLabelText("Include unrated games"));
    // Included anyway now, so the tick isn't sent twice.
    expect(within(row("Will be added")).getByText("3")).toBeInTheDocument();
    await user.click(screen.getByLabelText("Include unrated games"));
    expect(screen.getByLabelText("Add Cocoto Kart Racer (Wii)")).toBeChecked();
    expect(within(row("Will be added")).getByText("3")).toBeInTheDocument();
  });

  it("filters the unrated games by title, keeping ticks you can't see", async () => {
    fetchCatalogue.mockResolvedValue({
      fetchId: "f1",
      fetchedAt: "",
      plan: {
        ...PLAN,
        unratedLeftOut: [
          ...PLAN.unratedLeftOut,
          {
            igdbId: 30,
            platform: "gamecube",
            title: "Hidden Gem",
            rating: null,
            key: "gamecube:30",
          },
        ],
      },
    });
    const user = userEvent.setup();
    render(<ShelfIgdbFill configured onApplied={vi.fn()} />);
    await user.click(screen.getByRole("button", { name: "Fetch from IGDB" }));
    await user.click(screen.getByText("Unrated, left out: 2 games"));
    await user.click(screen.getByLabelText("Add Cocoto Kart Racer (Wii)"));
    await user.type(screen.getByLabelText("Filter unrated games by title"), "gem");

    expect(screen.queryByLabelText("Add Cocoto Kart Racer (Wii)")).toBeNull();
    await user.click(screen.getByLabelText("Add Hidden Gem (GameCube)"));
    await user.click(screen.getByRole("button", { name: "Apply" }));
    expect(applyFill).toHaveBeenCalledWith(
      "f1",
      expect.anything(),
      expect.arrayContaining(["wii:20005", "gamecube:30"]),
    );
  });

  it("re-plans with unrated games when you include them", async () => {
    previewFill.mockResolvedValue({
      ...PLAN,
      includeUnrated: true,
      add: [
        ...PLAN.add,
        { igdbId: 20005, platform: "wii", title: "Cocoto Kart Racer", rating: null },
      ],
      unrated: 1,
      unratedLeftOut: [],
    });
    const user = userEvent.setup();
    render(<ShelfIgdbFill configured onApplied={vi.fn()} />);
    await user.click(screen.getByRole("button", { name: "Fetch from IGDB" }));
    await user.click(screen.getByLabelText("Include unrated games"));

    expect(previewFill).toHaveBeenCalledWith("f1", 60, true);
    expect(within(row("Will be added")).getByText("3")).toBeInTheDocument();
    expect(screen.queryByRole("rowheader", { name: "Unrated, left out" })).toBeNull();
  });

  it("won't apply after switching unrated games on failed to preview", async () => {
    previewFill.mockRejectedValueOnce(new Error("Network error"));
    const user = userEvent.setup();
    render(<ShelfIgdbFill configured onApplied={vi.fn()} />);
    await user.click(screen.getByRole("button", { name: "Fetch from IGDB" }));
    await user.click(screen.getByLabelText("Include unrated games"));

    expect(screen.getByRole("alert")).toHaveTextContent(
      "This preview is for 3★, not 3★ with unrated games.",
    );
    expect(screen.getByRole("button", { name: "Apply" })).toBeDisabled();
  });

  it("shows the new preview when the shelf changed since the last one", async () => {
    applyFill.mockRejectedValue(
      new ApiError("The shelf changed since the preview.", 409, {
        plan: { ...PLAN, add: [], alreadyOnShelf: 5, ownedOnPc: [] },
      }),
    );
    const user = userEvent.setup();
    render(<ShelfIgdbFill configured onApplied={vi.fn()} />);
    await user.click(screen.getByRole("button", { name: "Fetch from IGDB" }));
    await user.click(screen.getByRole("button", { name: "Apply" }));

    expect(screen.getByText(/shelf changed since the preview/)).toBeInTheDocument();
    expect(within(row("Already on the shelf")).getByText("5")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Nothing to change" })).toBeDisabled();
  });

  it("says a failed fetch changed nothing", async () => {
    fetchCatalogue.mockRejectedValue(
      new ApiError("IGDB didn't send the whole catalogue. Nothing changed.", 502, {}),
    );
    const user = userEvent.setup();
    render(<ShelfIgdbFill configured onApplied={vi.fn()} />);
    await user.click(screen.getByRole("button", { name: "Fetch from IGDB" }));
    expect(screen.getByText(/Nothing changed/)).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "IGDB shelf preview" })).toBeNull();
  });

  it("won't apply an old cutoff after a cutoff change failed to preview", async () => {
    previewFill.mockRejectedValueOnce(new Error("Network error"));
    const user = userEvent.setup();
    render(<ShelfIgdbFill configured onApplied={vi.fn()} />);
    await user.click(screen.getByRole("button", { name: "Fetch from IGDB" }));
    await user.selectOptions(screen.getByLabelText("Minimum rating"), "40");

    expect(screen.getByRole("alert")).toHaveTextContent("This preview is for 3★, not 2★.");
    expect(screen.getByRole("button", { name: "Apply" })).toBeDisabled();

    previewFill.mockResolvedValueOnce({ ...PLAN, minRating: 40 });
    await user.click(screen.getByRole("button", { name: "Preview at 2★" }));
    expect(previewFill).toHaveBeenLastCalledWith("f1", 40, false);
    expect(screen.getByRole("button", { name: "Apply" })).toBeEnabled();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("lists every removal, and what was left out by reason", async () => {
    const remove = Array.from({ length: 12 }, (_, i) => ({
      id: i + 1,
      title: `Dropped ${i + 1}`,
      platform: "wii" as const,
      rating: 50,
    }));
    fetchCatalogue.mockResolvedValue({ fetchId: "f1", fetchedAt: "", plan: { ...PLAN, remove } });
    const user = userEvent.setup();
    render(<ShelfIgdbFill configured onApplied={vi.fn()} />);
    await user.click(screen.getByRole("button", { name: "Fetch from IGDB" }));

    await user.click(screen.getByText("Remove 12 games"));
    expect(screen.getByText("Dropped 1 (Wii)")).toBeInTheDocument();
    expect(screen.getByText("Dropped 12 (Wii)")).toBeInTheDocument();
    await user.click(screen.getByText("Left out 52 entries"));
    expect(screen.getByText("— WiiWare (a download, not a disc)")).toBeInTheDocument();
  });
});
