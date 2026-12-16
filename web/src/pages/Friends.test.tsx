import { afterEach, it, vi, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import Friends from "./Friends";
import { api } from "../api";

const games = [
  { title: "Portal 2", store: "steam", steam_appid: 620, tags: ["Online Co-op"] },
  { title: "Arena", store: "steam", steam_appid: 12, tags: ["PvP"] },
  { title: "Solo", store: "gog", tags: [] },
];
const library = (entries: unknown[]) =>
  JSON.stringify({ kind: "whatgamesnext-library", games: entries });
function file(text: string) {
  return Object.assign(new File([text], "games.json", { type: "application/json" }), {
    text: async () => text,
  });
}
afterEach(() => vi.restoreAllMocks());

it("filters the local library, compares privately, separates possible matches and clears the file", async () => {
  const user = userEvent.setup();
  const load = vi.spyOn(api, "friendsLibrary").mockResolvedValue(library(games));
  render(<Friends />);
  expect(await screen.findByText("Arena")).toBeInTheDocument();
  expect(screen.queryByText("Solo")).toBeNull();
  await user.click(screen.getByRole("button", { name: "Co-op only" }));
  expect(screen.queryByText("Arena")).toBeNull();
  expect(screen.getByText("Portal 2")).toBeInTheDocument();
  await user.upload(
    screen.getByLabelText("Compare a friend’s file"),
    file(library([{ ...games[0], notes: "private" }, games[2]])),
  );
  expect(await screen.findByText(/Confirmed matches/)).toBeInTheDocument();
  await user.click(screen.getByRole("button", { name: "All games" }));
  expect(screen.getByText(/Possible matches/)).toBeInTheDocument();
  expect(screen.getByText("Solo")).toBeInTheDocument();
  expect(screen.queryByText("private")).toBeNull();
  expect(load).toHaveBeenCalledTimes(1);
  expect(screen.getByRole("link", { name: "Launch Portal 2 in Steam" })).toHaveAttribute(
    "href",
    "steam://rungameid/620",
  );
  await user.click(screen.getByRole("button", { name: "Clear comparison" }));
  expect(screen.queryByText(/Possible matches/)).toBeNull();
  expect(screen.getByText("Arena")).toBeInTheDocument();
});

it("replaces old results on a bad file and handles zero overlap", async () => {
  vi.spyOn(api, "friendsLibrary").mockResolvedValue(library(games));
  const user = userEvent.setup();
  render(<Friends />);
  const input = await screen.findByLabelText("Compare a friend’s file");
  await user.upload(input, file(library([])));
  expect(await screen.findByText(/No shared games/)).toBeInTheDocument();
  await user.upload(input, file('{"kind":"whatgamesnext-backup","games":[]}'));
  expect(await screen.findByRole("alert")).toHaveTextContent(/Backups/);
  expect(screen.queryByText(/No shared games/)).toBeNull();
});

it("keeps the filter someone picked when a friend's file loads or is cleared", async () => {
  vi.spyOn(api, "friendsLibrary").mockResolvedValue(library(games));
  const user = userEvent.setup();
  render(<Friends />);
  await screen.findByText("Arena");
  await user.click(screen.getByRole("button", { name: "Co-op only" }));
  await user.upload(screen.getByLabelText("Compare a friend’s file"), file(library(games)));
  expect(await screen.findByText(/Confirmed matches/)).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Co-op only" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  expect(screen.queryByText("Arena")).toBeNull();
  await user.click(screen.getByRole("button", { name: "Clear comparison" }));
  expect(screen.getByRole("button", { name: "Co-op only" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
});
