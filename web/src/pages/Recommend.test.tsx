import { describe, expect, it, vi, beforeEach } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import Recommend from "./Recommend";
import { api } from "../api";
import { makeGame } from "../test-utils";

vi.mock("../api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../api")>();
  return {
    ...actual,
    api: { ...actual.api, recommend: vi.fn(), facets: vi.fn(), patchGame: vi.fn() },
  };
});

const recommend = vi.mocked(api.recommend);
const facets = vi.mocked(api.facets);

beforeEach(() => {
  recommend.mockReset();
  facets.mockReset();
  recommend.mockResolvedValue({
    mode: "play-next",
    count: 1,
    total: 1,
    results: [{ score: 0.9, reason: "rated 93", breakdown: null, game: makeGame() }],
  });
  facets.mockResolvedValue({ genres: ["Action"], tags: ["Roguelike"] });
});

describe("Recommend", () => {
  it("loads play-next on mount and shows results", async () => {
    render(<Recommend />);
    expect(await screen.findByText("Hades")).toBeInTheDocument();
    const params = recommend.mock.calls[0][0];
    expect(params.get("mode")).toBe("play-next");
    expect(params.get("time")).toBe("finish-within");
    expect(params.get("budget")).toBe("20");
  });

  it("refetches when switching modes", async () => {
    const user = userEvent.setup();
    render(<Recommend />);
    await screen.findByText("Hades");

    await user.click(screen.getByRole("tab", { name: "Quick wins" }));
    const params = recommend.mock.calls.at(-1)![0];
    expect(params.get("mode")).toBe("quick-wins");
  });

  it("sends no budget and hides the slider for Start something new", async () => {
    const user = userEvent.setup();
    render(<Recommend />);
    await screen.findByText("Hades");

    await user.click(screen.getByRole("button", { name: "Start something new" }));
    const params = recommend.mock.calls.at(-1)![0];
    expect(params.get("time")).toBe("start-new");
    expect(params.get("budget")).toBeNull();
    expect(screen.queryByLabelText("Time budget")).not.toBeInTheDocument();
    expect(screen.getByText(/commit to something long/)).toBeInTheDocument();
  });

  it("reads the budget as a session for Play for, from 30 minutes to 8 hours", async () => {
    const user = userEvent.setup();
    render(<Recommend />);
    await screen.findByText("Hades");

    await user.click(screen.getByRole("button", { name: "Play for" }));
    expect(screen.getByRole("button", { name: "Play for" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    let params = recommend.mock.calls.at(-1)![0];
    expect(params.get("time")).toBe("play-for");
    expect(params.get("budget")).toBe("1");
    expect(screen.getByText(/right now/)).toBeInTheDocument();

    const slider = screen.getByLabelText("Time budget");
    fireEvent.change(slider, { target: { value: slider.getAttribute("max")! } });
    await waitFor(() => expect(recommend.mock.calls.at(-1)![0].get("budget")).toBe("8"));
    params = recommend.mock.calls.at(-1)![0];
    expect(params.get("time")).toBe("play-for");
  });

  it("keeps a separate budget for each time mode", async () => {
    const user = userEvent.setup();
    render(<Recommend />);
    await screen.findByText("Hades");

    fireEvent.change(screen.getByLabelText("Time budget"), { target: { value: "0" } });
    await user.click(screen.getByRole("button", { name: "Play for" }));
    expect(recommend.mock.calls.at(-1)![0].get("budget")).toBe("1");
    await user.click(screen.getByRole("button", { name: "Finish within" }));
    expect(recommend.mock.calls.at(-1)![0].get("budget")).toBe("0.5");
  });

  it("doesn't offer Start something new in Tonight and Quick wins, and remembers it", async () => {
    const user = userEvent.setup();
    render(<Recommend />);
    await screen.findByText("Hades");
    await user.click(screen.getByRole("button", { name: "Start something new" }));

    for (const name of ["Tonight", "Quick wins"]) {
      await user.click(screen.getByRole("tab", { name }));
      expect(screen.getByRole("button", { name: "Start something new" })).toBeDisabled();
      expect(screen.getByRole("button", { name: "Finish within" })).toHaveAttribute(
        "aria-pressed",
        "true",
      );
      expect(recommend.mock.calls.at(-1)![0].get("time")).toBe("finish-within");
    }

    await user.click(screen.getByRole("tab", { name: "Play next" }));
    expect(recommend.mock.calls.at(-1)![0].get("time")).toBe("start-new");
  });

  it("suggests Play for when nothing in Quick wins can be finished in time", async () => {
    const user = userEvent.setup();
    render(<Recommend />);
    await screen.findByText("Hades");

    recommend.mockResolvedValue({ mode: "quick-wins", count: 0, total: 0, results: [] });
    await user.click(screen.getByRole("tab", { name: "Quick wins" }));
    expect(await screen.findByText(/can be finished in 20h/)).toBeInTheDocument();
  });

  it("lets the budget go down to half an hour and one hour", async () => {
    render(<Recommend />);
    await screen.findByText("Hades");
    const slider = screen.getByLabelText("Time budget");

    fireEvent.change(slider, { target: { value: "0" } });
    await waitFor(() => expect(recommend.mock.calls.at(-1)![0].get("budget")).toBe("0.5"));
    expect(screen.getByText("30m")).toBeInTheDocument();

    fireEvent.change(slider, { target: { value: "1" } });
    await waitFor(() => expect(recommend.mock.calls.at(-1)![0].get("budget")).toBe("1"));

    fireEvent.change(slider, { target: { value: "2" } });
    await waitFor(() => expect(recommend.mock.calls.at(-1)![0].get("budget")).toBe("2"));
  });

  it("shows the empty state when nothing matches", async () => {
    recommend.mockResolvedValue({ mode: "play-next", count: 0, total: 0, results: [] });
    render(<Recommend />);
    expect(await screen.findByText(/Nothing matched this mode/)).toBeInTheDocument();
  });

  it("shows an error notice when the request fails", async () => {
    recommend.mockRejectedValue(new Error("api down"));
    render(<Recommend />);
    expect(await screen.findByText("api down")).toBeInTheDocument();
  });

  it("sends the default score weights", async () => {
    render(<Recommend />);
    await screen.findByText("Hades");

    const params = recommend.mock.calls[0][0];
    expect(params.get("w_rating")).toBe("1");
    expect(params.get("w_unplayed")).toBe("0.8");
    expect(params.get("w_lengthFit")).toBe("0.6");
    expect(params.get("w_recency")).toBe("0.3");
    // These mirror DEFAULT_WEIGHTS in server/src/lib/score.ts by hand, so this
    // is the only thing that would catch the two drifting apart.
    expect(params.get("w_taste")).toBe("0.7");
  });

  it("refetches with an adjusted weight", async () => {
    const user = userEvent.setup();
    render(<Recommend />);
    await screen.findByText("Hades");

    await user.click(screen.getByRole("button", { name: "Tune" }));
    fireEvent.change(screen.getByLabelText("Rating weight"), { target: { value: "0" } });

    await waitFor(() => expect(recommend.mock.calls.at(-1)![0].get("w_rating")).toBe("0"));
  });

  it("hides the weight sliders for modes that ignore them, but keeps the filters", async () => {
    const user = userEvent.setup();
    render(<Recommend />);
    await screen.findByText("Hades");
    await user.click(screen.getByRole("button", { name: "Tune" }));
    expect(screen.getByLabelText("Rating weight")).toBeInTheDocument();

    await user.click(screen.getByRole("tab", { name: "Quick wins" }));
    expect(screen.queryByLabelText("Rating weight")).not.toBeInTheDocument();
    expect(screen.getByLabelText("Filter by genre")).toBeInTheDocument();
  });

  it("refetches with the genre and difficulty filters applied", async () => {
    const user = userEvent.setup();
    render(<Recommend />);
    await screen.findByText("Hades");
    await user.click(screen.getByRole("button", { name: "Tune" }));

    await user.selectOptions(screen.getByLabelText("Filter by genre"), "Action");
    expect(recommend.mock.calls.at(-1)![0].get("genre")).toBe("Action");

    await user.selectOptions(screen.getByLabelText("Maximum difficulty"), "3");
    expect(recommend.mock.calls.at(-1)![0].get("maxDifficulty")).toBe("3");
  });

  it("restores the defaults after a reset", async () => {
    const user = userEvent.setup();
    render(<Recommend />);
    await screen.findByText("Hades");
    await user.click(screen.getByRole("button", { name: "Tune" }));

    const reset = screen.getByRole("button", { name: "Reset to defaults" });
    expect(reset).toBeDisabled();

    fireEvent.change(screen.getByLabelText("Recency weight"), { target: { value: "2" } });
    await waitFor(() => expect(reset).toBeEnabled());

    await user.click(reset);
    await waitFor(() => expect(recommend.mock.calls.at(-1)![0].get("w_recency")).toBe("0.3"));
  });

  it("announces which mode is selected", async () => {
    const user = userEvent.setup();
    render(<Recommend />);
    await screen.findByText("Hades");

    expect(screen.getByRole("tab", { selected: true })).toHaveAccessibleName("Play next");

    await user.click(screen.getByRole("tab", { name: "Quick wins" }));
    expect(screen.getByRole("tab", { selected: true })).toHaveAccessibleName("Quick wins");
  });

  it("moves between modes with the arrow keys, wrapping at the ends", async () => {
    const user = userEvent.setup();
    render(<Recommend />);
    await screen.findByText("Hades");

    // Only the selected tab is reachable by Tab; arrows move within the list.
    screen.getByRole("tab", { name: "Play next" }).focus();
    await user.keyboard("{ArrowRight}");
    expect(screen.getByRole("tab", { selected: true })).toHaveAccessibleName("Tonight");
    expect(screen.getByRole("tab", { name: "Tonight" })).toHaveFocus();

    await user.keyboard("{ArrowLeft}{ArrowLeft}");
    expect(screen.getByRole("tab", { selected: true })).toHaveAccessibleName("Surprise me");

    await user.keyboard("{Home}");
    expect(screen.getByRole("tab", { selected: true })).toHaveAccessibleName("Play next");
    await user.keyboard("{End}");
    expect(screen.getByRole("tab", { selected: true })).toHaveAccessibleName("Surprise me");
  });

  it("keeps only the selected mode in the tab order", async () => {
    render(<Recommend />);
    await screen.findByText("Hades");

    const tabs = screen.getAllByRole("tab");
    expect(tabs.filter((t) => t.getAttribute("tabindex") === "0")).toHaveLength(1);
    expect(screen.getByRole("tab", { name: "Play next" })).toHaveAttribute("tabindex", "0");
  });

  it("shows placeholder cards rather than an empty page while loading", async () => {
    let resolve!: (v: Awaited<ReturnType<typeof api.recommend>>) => void;
    recommend.mockReturnValue(new Promise((r) => (resolve = r)));
    render(<Recommend />);

    expect(screen.getByRole("status")).toHaveTextContent("Loading");
    resolve({ mode: "play-next", count: 0, total: 0, results: [] });
    await waitFor(() => expect(screen.queryByRole("status")).not.toBeInTheDocument());
  });

  it("points at the filters when they are what excluded everything", async () => {
    const user = userEvent.setup();
    render(<Recommend />);
    await screen.findByText("Hades");
    await user.click(screen.getByRole("button", { name: "Tune" }));

    recommend.mockResolvedValue({ mode: "play-next", count: 0, total: 0, results: [] });
    await user.selectOptions(screen.getByLabelText("Filter by genre"), "Action");

    expect(await screen.findByText(/with your current filters/)).toBeInTheDocument();
  });

  it("hides the time budget in modes that ignore it, and keeps it where it counts", async () => {
    const user = userEvent.setup();
    render(<Recommend />);
    await screen.findByText("Hades");

    for (const name of ["Backlog shame", "Hidden gems", "Classics you missed"]) {
      await user.click(screen.getByRole("tab", { name }));
      expect(screen.queryByLabelText("Time budget"), name).not.toBeInTheDocument();
      expect(recommend.mock.calls.at(-1)![0].get("budget"), name).toBeNull();
    }
    for (const name of ["Play next", "Tonight", "Quick wins", "Surprise me"]) {
      await user.click(screen.getByRole("tab", { name }));
      expect(screen.getByLabelText("Time budget"), name).toBeInTheDocument();
    }
  });

  it("asks a surprise reroll to skip the game it just showed", async () => {
    const user = userEvent.setup();
    recommend.mockResolvedValue({
      mode: "surprise",
      count: 1,
      total: 1,
      results: [
        { score: 0.9, reason: "surprise pick", breakdown: null, game: makeGame({ id: 7 }) },
      ],
    });
    render(<Recommend />);
    await screen.findByText("Hades");
    await user.click(screen.getByRole("tab", { name: "Surprise me" }));
    await waitFor(() => expect(recommend.mock.calls.at(-1)![0].get("mode")).toBe("surprise"));
    await screen.findByText("Hades");

    await user.click(screen.getByRole("button", { name: /Reroll/ }));
    await waitFor(() => expect(recommend.mock.calls.at(-1)![0].get("exclude")).toBe("7"));
  });

  it("says the defaults are in use when every weight is zero", async () => {
    const user = userEvent.setup();
    render(<Recommend />);
    await screen.findByText("Hades");
    await user.click(screen.getByRole("button", { name: "Tune" }));
    expect(screen.queryByText(/All weights are off/)).not.toBeInTheDocument();

    recommend.mockResolvedValue({
      mode: "play-next",
      count: 1,
      total: 1,
      weightsFallback: true,
      results: [{ score: 0.9, reason: "rated 93", breakdown: null, game: makeGame() }],
    });
    fireEvent.change(screen.getByLabelText("Rating weight"), { target: { value: "0" } });
    expect(await screen.findByText(/All weights are off/)).toBeInTheDocument();
  });
});

describe("Recommend feedback", () => {
  it("puts feedback buttons on recommendation cards", async () => {
    render(<Recommend />);
    expect(
      await screen.findByRole("button", { name: "Not tonight for Hades" }),
    ).toBeInTheDocument();
  });

  it("says how many games feedback set aside, and links to them", async () => {
    recommend.mockResolvedValue({
      mode: "play-next",
      count: 1,
      total: 1,
      setAside: 2,
      results: [{ score: 0.9, reason: "rated 93", breakdown: null, game: makeGame() }],
    });
    render(<Recommend />);
    expect(await screen.findByText(/2 games set aside/)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "See them in the Library" })).toHaveAttribute(
      "href",
      "?view=library&setAside=1",
    );
  });

  it("says nothing when no game is set aside", async () => {
    render(<Recommend />);
    await screen.findByText("Hades");
    expect(screen.queryByText(/set aside/)).toBeNull();
  });
});
