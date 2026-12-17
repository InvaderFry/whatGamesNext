import { describe, expect, it, vi, beforeEach } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import App from "./App";
import { api } from "./api";

vi.mock("./api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./api")>();
  return {
    ...actual,
    api: {
      ...actual.api,
      games: vi.fn(),
      facets: vi.fn(),
      recommend: vi.fn(),
      queue: vi.fn(),
      continuing: vi.fn(),
      friendsLibrary: vi.fn(),
      stats: vi.fn(),
      settings: vi.fn(),
      syncStatus: vi.fn(),
      openRecap: vi.fn(),
      dismissRecap: vi.fn(),
    },
  };
});

beforeEach(() => {
  window.history.replaceState(null, "", "/");
  vi.mocked(api.openRecap).mockReset().mockResolvedValue({ recap: null });
  vi.mocked(api.dismissRecap)
    .mockReset()
    .mockResolvedValue({ gapDays: 7, lastVisit: "2026-12-17T00:00:00.000Z", dismissed: true });
  vi.mocked(api.games).mockResolvedValue({ count: 0, games: [] });
  vi.mocked(api.facets).mockResolvedValue({ genres: [], tags: [] });
  vi.mocked(api.recommend).mockResolvedValue({
    mode: "play-next",
    count: 0,
    total: 0,
    results: [],
  });
});

describe("App", () => {
  it("opens on the Recommend tab and leaves the URL clean", () => {
    render(<App />);
    expect(screen.getByRole("button", { name: "What next?" })).toHaveClass("active");
    expect(window.location.search).toBe("");
  });

  it("boots straight into the tab named in the URL", () => {
    window.history.replaceState(null, "", "/?view=library");
    render(<App />);
    expect(screen.getByRole("button", { name: "Library" })).toHaveClass("active");
    expect(screen.getByLabelText("Search titles")).toBeInTheDocument();
  });

  it("records the tab in the URL when it changes, and clears it on the default", async () => {
    const user = userEvent.setup();
    render(<App />);

    await user.click(screen.getByRole("button", { name: "Library" }));
    expect(window.location.search).toBe("?view=library");

    await user.click(screen.getByRole("button", { name: "What next?" }));
    expect(window.location.search).toBe("");
  });

  it("marks the active page for assistive tech, not just visually", async () => {
    const user = userEvent.setup();
    render(<App />);
    expect(screen.getByRole("button", { name: "What next?" })).toHaveAttribute(
      "aria-current",
      "page",
    );
    expect(screen.getByRole("button", { name: "Library" })).not.toHaveAttribute("aria-current");

    await user.click(screen.getByRole("button", { name: "Library" }));
    expect(screen.getByRole("button", { name: "Library" })).toHaveAttribute("aria-current", "page");
  });

  it("routes to every tab it advertises", async () => {
    const user = userEvent.setup();
    vi.mocked(api.friendsLibrary).mockResolvedValue('{"kind":"whatgamesnext-library","games":[]}');
    vi.mocked(api.continuing).mockResolvedValue({ games: [] });
    vi.mocked(api.queue).mockResolvedValue({ games: [] });
    vi.mocked(api.stats).mockResolvedValue({
      statusCounts: { unplayed: 0, playing: 0, finished: 0, abandoned: 0 },
      finishedByYear: [],
      untrackedFinishes: 0,
      finishedThisYear: 0,
      finishedLastYear: 0,
      backlog: {
        games: 0,
        knownHours: 0,
        unknownLength: 0,
        estimatedHours: null,
        medianLength: null,
      },
      genres: [],
      personal: { rated: 0, average: null, top: [] },
      taste: { observations: 0, baseline: 50, liked: [], disliked: [] },
      totalPlaytimeHours: 0,
      abandonmentRate: null,
      recentFinishes: [],
    });
    render(<App />);

    // A tab in the nav that renders nothing is the failure mode here — each of
    // these pages arrived in a separate change.
    const pages: [string, () => Promise<HTMLElement>][] = [
      ["Continue", () => screen.findByText(/mark a game as playing/i)],
      ["Shortlist", () => screen.findByText(/shortlist is empty/)],
      ["Library", () => screen.findByLabelText("Search titles")],
      ["Friends", () => screen.findByText("Play together")],
      ["Stats", () => screen.findByText("Library by status")],
    ];
    for (const [label, marker] of pages) {
      await user.click(screen.getByRole("button", { name: label }));
      expect(await marker(), `${label} rendered nothing`).toBeInTheDocument();
    }
  });

  it("ignores an unknown view rather than rendering nothing", () => {
    window.history.replaceState(null, "", "/?view=bogus");
    render(<App />);
    expect(screen.getByRole("button", { name: "What next?" })).toHaveClass("active");
  });

  describe("Since you were last here", () => {
    const recap = {
      since: "2026-12-07T19:00:00.000Z",
      shownAt: "2026-12-15T19:00:00.000Z",
      earliest: null,
      minutes: 300,
      gamesPlayed: 1,
      played: [
        {
          key: "game:1",
          game_id: 1,
          title: "Hades",
          platform: "pc" as const,
          minutes: 300,
          from: null,
          to: "2026-12-12T19:00:00.000Z",
        },
      ],
      finished: [],
      stalled: null,
      pick: { id: 2, title: "Celeste", reason: "highly rated" },
    };

    it("asks once on launch and shows nothing when no recap is due", async () => {
      render(<App />);
      await waitFor(() => expect(api.openRecap).toHaveBeenCalledTimes(1));
      expect(screen.queryByText("Since you were last here")).not.toBeInTheDocument();
    });

    it("shows the recap above the page, and dismissing it tells the server", async () => {
      vi.mocked(api.openRecap).mockResolvedValue({ recap });
      const user = userEvent.setup();
      render(<App />);
      expect(
        await screen.findByRole("region", { name: "Since you were last here" }),
      ).toBeInTheDocument();
      await user.click(screen.getByRole("button", { name: "Got it" }));
      expect(screen.queryByRole("region", { name: "Since you were last here" })).toBeNull();
      expect(api.dismissRecap).toHaveBeenCalledExactlyOnceWith(recap.shownAt);
    });

    it("opens the page a link points to and puts the recap away", async () => {
      vi.mocked(api.openRecap).mockResolvedValue({ recap });
      const user = userEvent.setup();
      render(<App />);
      await user.click(await screen.findByRole("button", { name: "See History" }));
      expect(screen.getByRole("button", { name: "History" })).toHaveAttribute(
        "aria-current",
        "page",
      );
      expect(screen.queryByRole("region", { name: "Since you were last here" })).toBeNull();
      expect(api.dismissRecap).toHaveBeenCalledTimes(1);
    });

    it("shows nothing if the server can't be asked", async () => {
      vi.mocked(api.openRecap).mockRejectedValue(new Error("offline"));
      render(<App />);
      await waitFor(() => expect(api.openRecap).toHaveBeenCalled());
      expect(screen.queryByText("Since you were last here")).not.toBeInTheDocument();
    });
  });
});
