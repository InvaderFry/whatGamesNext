import { it, vi, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { api } from "../api";
import { makeGame } from "../test-utils";
import Continue from "./Continue";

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
