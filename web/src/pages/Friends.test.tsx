import { afterEach, describe, it, vi, expect } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import Friends from "./Friends";
import { api, type Game } from "../api";
import { makeGame } from "../test-utils";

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
  await user.click(screen.getByRole("button", { name: "Co-op" }));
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
  await user.click(screen.getByRole("button", { name: "Co-op" }));
  await user.upload(screen.getByLabelText("Compare a friend’s file"), file(library(games)));
  expect(await screen.findByText(/Confirmed matches/)).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Co-op" })).toHaveAttribute("aria-pressed", "true");
  expect(screen.queryByText("Arena")).toBeNull();
  await user.click(screen.getByRole("button", { name: "Clear comparison" }));
  expect(screen.getByRole("button", { name: "Co-op" })).toHaveAttribute("aria-pressed", "true");
});

it("lists only labelled games under Online and Local co-op, and plain Co-op under Co-op", async () => {
  vi.spyOn(api, "friendsLibrary").mockResolvedValue(
    library([
      { title: "Online", store: "steam", tags: ["Online Co-op"] },
      { title: "Couch", store: "steam", tags: ["Shared/Split Screen Co-op"] },
      { title: "Split only", store: "steam", tags: ["Split Screen"] },
      { title: "Plain", store: "steam", tags: ["Co-op"] },
    ]),
  );
  const user = userEvent.setup();
  render(<Friends />);
  await screen.findByText("Plain");
  const listed = () =>
    screen.queryAllByRole("listitem").map((li) => li.querySelector("strong")!.textContent);
  await user.click(screen.getByRole("button", { name: "Online co-op" }));
  expect(listed()).toEqual(["Online"]);
  await user.click(screen.getByRole("button", { name: "Local co-op" }));
  expect(listed()).toEqual(["Couch"]);
  await user.click(screen.getByRole("button", { name: "Co-op" }));
  expect(listed()).toEqual(["Online", "Couch", "Plain"]);
});

it("explains each skipped match, with the friend's candidates", async () => {
  vi.spyOn(api, "friendsLibrary").mockResolvedValue(
    library([{ title: "Doom", store: "steam", tags: [] }]),
  );
  const user = userEvent.setup();
  render(<Friends />);
  await user.upload(
    await screen.findByLabelText("Compare a friend’s file"),
    file(
      library([
        { title: "Doom", store: "steam", steam_appid: 2280, release_year: 1993 },
        { title: "DOOM", store: "steam", steam_appid: 379720, release_year: 2016 },
      ]),
    ),
  );
  expect(await screen.findByText(/1 ambiguous or conflicting/)).toBeInTheDocument();
  await user.click(screen.getByText("Skipped"));
  expect(screen.getByText("Your friend has more than one game with this title.")).toBeVisible();
  expect(screen.getByText("Friend’s: Doom · Steam · 1993 · Steam app 2280")).toBeVisible();
  expect(screen.getByText("Friend’s: DOOM · Steam · 2016 · Steam app 379720")).toBeVisible();
});

it("shows a game the sender's file calls online co-op under every filter that should list it", async () => {
  vi.spyOn(api, "friendsLibrary").mockResolvedValue(
    JSON.stringify({
      kind: "whatgamesnext-library",
      version: 2,
      // A label this app doesn't know, split by the app that sent it.
      games: [
        { title: "Future", store: "steam", tags: ["Online Co-op (Crossplay)"], coop: ["online"] },
      ],
    }),
  );
  const user = userEvent.setup();
  render(<Friends />);
  for (const filter of ["Multiplayer", "Co-op", "Online co-op"]) {
    await user.click(await screen.findByRole("button", { name: filter }));
    expect(screen.getByText("Future"), filter).toBeInTheDocument();
    expect(screen.getByText("Online Co-op"), filter).toBeInTheDocument();
    expect(screen.queryByText("No multiplayer tags")).toBeNull();
  }
  await user.click(screen.getByRole("button", { name: "Local co-op" }));
  expect(screen.queryByText("Future")).toBeNull();
});

describe("Play together", () => {
  const candidates = [
    { title: "Portal 2", steam_appid: 620, play_modes: ["Online Co-op"] },
    { title: "Couch Party", steam_appid: 30, play_modes: ["Local Co-Op"] },
    {
      title: "Mario Party 8",
      steam_appid: null,
      store: "shelf",
      platform: "wii",
      ownership: "borrowable",
      play_modes: ["Local Multiplayer"],
    },
  ].map((g, i) => ({
    score: 0.9 - i / 10,
    reason: `reason ${i}`,
    game: { ...makeGame({ id: i + 1, ...(g as Partial<Game>) }), play_modes_corrected: false },
  }));
  const own = library([
    { title: "Portal 2", store: "steam", steam_appid: 620, tags: ["Online Co-op"] },
    { title: "Couch Party", store: "steam", steam_appid: 30, tags: ["Local Co-Op"] },
  ]);
  // Only in the friend's file: none of it may reach the server.
  const theirs = library([
    { title: "Portal 2", store: "steam", steam_appid: 620, tags: ["Online Co-op"] },
    { title: "Secret Friend Game", store: "epic", epic_app_name: "friend-only-id", tags: [] },
  ]);

  function serve() {
    return vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = String(input);
      if (url.startsWith("/api/library-export")) return new Response(own);
      if (url === "/api/recommend/together")
        return Response.json({ total: candidates.length, results: candidates });
      return new Response("{}", { status: 404 });
    });
  }

  it("lists online games you both own and local ones you have, a borrowable disc labelled", async () => {
    serve();
    const user = userEvent.setup();
    render(<Friends />);
    await user.upload(await screen.findByLabelText("Compare a friend’s file"), file(theirs));
    const online = await screen.findByRole("region", { name: /Online, you both own it/ });
    const local = screen.getByRole("region", { name: /On one screen, your copy/ });
    expect(
      within(online)
        .getAllByRole("listitem")
        .map((li) => li.querySelector("strong")?.textContent),
    ).toEqual(["Portal 2"]);
    expect(
      within(local)
        .getAllByRole("listitem")
        .map((li) => li.querySelector("strong")?.textContent),
    ).toEqual(["Couch Party", "Mario Party 8"]);
    const disc = within(local).getByText("Mario Party 8").closest("li")!;
    expect(within(disc).getByText("Borrow first")).toBeInTheDocument();
  });

  it("sends nothing from the friend's file to the server", async () => {
    const fetch = serve();
    const user = userEvent.setup();
    render(<Friends />);
    await user.upload(await screen.findByLabelText("Compare a friend’s file"), file(theirs));
    await screen.findByRole("region", { name: /Online, you both own it/ });
    expect(fetch.mock.calls.map(([url]) => String(url))).toContain("/api/recommend/together");
    for (const [url, init] of fetch.mock.calls) {
      const sent = `${String(url)} ${JSON.stringify(init?.body ?? "")}`;
      expect(sent).not.toMatch(/Secret Friend Game|friend-only-id/);
      expect(init?.method ?? "GET").toBe("GET");
    }
  });
});
