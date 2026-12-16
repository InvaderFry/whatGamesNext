import { it, vi, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { api } from "../api";
import { makeGame } from "../test-utils";
import Continue from "./Continue";
import { borrowedLabel } from "../components/GameCard";

it("shows activity, notes and launch, and saves a progress estimate", async () => {
  const game = makeGame({
    status: "playing",
    notes: "Find the key",
    last_played_at: "2026-12-01T00:00:00.000Z",
    remaining_hours: 3,
  });
  vi.spyOn(api, "continuing").mockResolvedValue({ games: [{ ...game, activity: "recent" }] });
  const patch = vi
    .spyOn(api, "patchGame")
    .mockResolvedValue({ ...game, progress_pct: 50, remaining_hours: 10.5 });
  render(<Continue />);
  expect(await screen.findByText(/Recently played/)).toBeInTheDocument();
  expect(screen.getByText(/2026-12-01/)).toBeInTheDocument();
  expect(screen.getByText("Find the key")).toBeInTheDocument();
  expect(screen.getByRole("link", { name: "Launch Hades in Steam" })).toHaveAttribute(
    "href",
    "steam://rungameid/1145360",
  );
  await userEvent.selectOptions(screen.getByLabelText("Progress for Hades"), "50");
  expect(patch).toHaveBeenCalledWith(1, { progress_pct: 50 });
  expect(await screen.findByText(/10.5h left/)).toBeInTheDocument();
});

it("explains how to start an empty list", async () => {
  vi.spyOn(api, "continuing").mockResolvedValue({ games: [] });
  render(<Continue />);
  expect(await screen.findByText(/mark a game as playing/i)).toBeInTheDocument();
});

it("groups borrowed discs with what you're doing with each one", async () => {
  const daysAgo = (n: number) => new Date(Date.now() - n * 86_400_000).toISOString();
  const disc = (
    id: number,
    title: string,
    status: "playing" | "unplayed" | "finished",
    days: number,
  ) => ({
    ...makeGame({
      id,
      title,
      status,
      store: "shelf",
      platform: "wii",
      ownership: "borrowed",
      borrowed_at: daysAgo(days),
      steam_appid: null,
      remaining_hours: 8,
    }),
    activity: "borrowed" as const,
  });
  vi.spyOn(api, "continuing").mockResolvedValue({
    games: [
      disc(1, "Super Mario Galaxy", "playing", 12),
      disc(2, "Wii Sports", "unplayed", 5),
      disc(3, "Okami", "finished", 40),
    ],
  });
  render(<Continue />);
  expect(await screen.findByRole("heading", { name: /Borrowed/ })).toHaveTextContent("Borrowed 3");
  expect(screen.getByText("Playing · borrowed 12 days ago")).toBeInTheDocument();
  expect(screen.getByText("Not started · borrowed 5 days ago")).toBeInTheDocument();
  expect(screen.getByText("Finished · ready to return")).toBeInTheDocument();
  // Only the one under way gets time left and a progress estimate.
  expect(screen.getAllByText(/8h left/)).toHaveLength(1);
  expect(screen.getByLabelText("Progress for Super Mario Galaxy")).toBeInTheDocument();
  expect(screen.queryByLabelText("Progress for Wii Sports")).toBeNull();
  // The line says how long ago, so the card doesn't repeat it as a badge.
  expect(screen.queryByText(/borrowed \d+d ago/)).toBeNull();
});

it("says today and one day plainly, and that an abandoned disc can go back", () => {
  const now = new Date().toISOString();
  expect(borrowedLabel({ status: "unplayed", borrowed_at: now })).toBe(
    "Not started · borrowed today",
  );
  expect(
    borrowedLabel({
      status: "playing",
      borrowed_at: new Date(Date.now() - 86_400_000 - 1000).toISOString(),
    }),
  ).toBe("Playing · borrowed 1 day ago");
  expect(borrowedLabel({ status: "abandoned", borrowed_at: now })).toBe(
    "Abandoned · ready to return",
  );
});
