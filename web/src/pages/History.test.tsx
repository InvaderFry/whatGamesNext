import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import History from "./History";
import { api, type HistoryWeek } from "../api";

vi.mock("../api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../api")>();
  return { ...actual, api: { ...actual.api, history: vi.fn() } };
});

const history = vi.mocked(api.history);

function week(start: string, overrides: Partial<HistoryWeek> = {}): HistoryWeek {
  return { start, minutes: 0, played: [], started: [], finished: [], abandoned: [], ...overrides };
}

beforeEach(() => {
  history.mockReset();
});

describe("History", () => {
  it("shows each week's hours with the syncs that bound them", async () => {
    history.mockResolvedValue({
      since: "2025-11-01T10:00:00.000Z",
      more: false,
      weeks: [
        week("2025-12-08", {
          minutes: 150,
          played: [
            {
              key: "game:1",
              game_id: 1,
              title: "Hades",
              platform: "pc",
              minutes: 120,
              from: "2025-12-03T12:00:00.000Z",
              to: "2025-12-10T12:00:00.000Z",
            },
            {
              key: "igdb:1234",
              game_id: null,
              title: "Wii Sports",
              platform: "wii",
              minutes: 30,
              from: null,
              to: "2025-12-09T12:00:00.000Z",
            },
          ],
          started: [
            {
              game_id: 1,
              title: "Hades",
              platform: "pc",
              at: "2025-12-03T12:00:00.000Z",
              source: "sync",
            },
          ],
          finished: [
            { game_id: 2, title: "Celeste", platform: "pc", at: "2025-12-11", source: "manual" },
          ],
        }),
      ],
    });
    render(<History />);
    const card = await screen.findByRole("region", { name: "Week of 8 Dec 2025" });
    expect(within(card).getByText("2.5h played")).toBeInTheDocument();
    expect(within(card).getByText("2h · between 3 and 10 Dec 2025")).toBeInTheDocument();
    // A removed shelf disc keeps its console, and an older entry says only when it was seen.
    expect(within(card).getByText("Wii")).toBeInTheDocument();
    expect(within(card).getByText("30m · seen 9 Dec 2025")).toBeInTheDocument();
    expect(within(card).getByText(/3 Dec 2025 · inferred from Steam playtime/)).toBeInTheDocument();
    expect(within(card).getByText("11 Dec 2025")).toBeInTheDocument();
    expect(within(card).queryByText("Abandoned")).not.toBeInTheDocument();
  });

  it("explains an empty history instead of showing nothing", async () => {
    history.mockResolvedValue({ since: "2025-11-01T10:00:00.000Z", more: false, weeks: [] });
    render(<History />);
    expect(await screen.findByText(/Nothing recorded yet/)).toBeInTheDocument();
    expect(screen.getByText(/Recorded since 1 Nov 2025/)).toBeInTheDocument();
  });

  it("loads older weeks after the ones it has", async () => {
    history
      .mockResolvedValueOnce({
        since: null,
        more: true,
        weeks: [
          week("2025-12-08", {
            minutes: 60,
            abandoned: [
              {
                game_id: 3,
                title: "Control",
                platform: "pc",
                at: "2025-12-09T12:00:00Z",
                source: "manual",
              },
            ],
          }),
        ],
      })
      .mockResolvedValueOnce({
        since: null,
        more: false,
        weeks: [
          week("2025-12-01", {
            minutes: 0,
            finished: [
              { game_id: 2, title: "Celeste", platform: "pc", at: "2025-12-02", source: "manual" },
            ],
          }),
        ],
      });
    render(<History />);
    await userEvent.click(await screen.findByRole("button", { name: "Older weeks" }));
    expect(await screen.findByRole("region", { name: "Week of 1 Dec 2025" })).toBeInTheDocument();
    expect(screen.getByRole("region", { name: "Week of 8 Dec 2025" })).toBeInTheDocument();
    expect(history).toHaveBeenLastCalledWith(1);
    expect(screen.queryByRole("button", { name: "Older weeks" })).not.toBeInTheDocument();
  });
});
