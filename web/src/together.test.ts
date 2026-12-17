import { describe, expect, it } from "vitest";
import type { Game, TogetherCandidate } from "./api";
import { compareLibraries, type SharedGame } from "./comparison";
import { makeGame } from "./test-utils";
import { playTogether } from "./together";

let nextId = 1;
const rec = (overrides: Partial<Game>, play_modes_corrected = false): TogetherCandidate => ({
  score: 0.5,
  reason: "well reviewed",
  game: {
    ...makeGame({ id: nextId++, steam_appid: null, play_modes: ["Online Co-op"], ...overrides }),
    play_modes_corrected,
  },
});
/** How a candidate appears in your own Friends export. */
const shared = (g: TogetherCandidate["game"], overrides: Partial<SharedGame> = {}): SharedGame => ({
  title: g.title,
  store: g.store,
  steam_appid: g.steam_appid,
  epic_app_name: g.epic_app_name,
  release_year: null,
  tags: g.play_modes,
  coop: [],
  ...overrides,
});
const friendGame = (title: string, overrides: Partial<SharedGame> = {}): SharedGame => ({
  title,
  store: "steam",
  steam_appid: null,
  epic_app_name: null,
  release_year: null,
  tags: [],
  coop: [],
  ...overrides,
});
const titles = (entries: { rec: TogetherCandidate }[]) => entries.map((e) => e.rec.game.title);

function lists(
  candidates: TogetherCandidate[],
  theirs: SharedGame[],
  extraMine: SharedGame[] = [],
) {
  const mine = [...candidates.filter((r) => r.game.store !== "shelf").map((r) => shared(r.game))];
  return playTogether(candidates, compareLibraries([...mine, ...extraMine], theirs));
}

describe("playTogether", () => {
  it("lists a shared online game however far down your own ranking it sits", () => {
    const candidates = Array.from({ length: 60 }, (_, i) => rec({ title: `Mine ${i}` }));
    const last = candidates.at(-1)!.game;
    const { online } = lists(candidates, [friendGame(last.title, { steam_appid: 99 })]);
    expect(titles(online)).toEqual(["Mine 59"]);
  });

  it("keeps the server's order and marks title-only matches tentative", () => {
    const a = rec({ title: "Alpha", steam_appid: 1 });
    const b = rec({ title: "Beta" });
    const { online } = lists([a, b], [friendGame("Beta"), friendGame("Alpha", { steam_appid: 1 })]);
    expect(online.map((e) => [e.rec.game.title, e.tentative])).toEqual([
      ["Alpha", false],
      ["Beta", true],
    ]);
  });

  it("leaves out a title your friend has twice", () => {
    const { online } = lists([rec({ title: "Doom" })], [friendGame("Doom"), friendGame("DOOM")]);
    expect(online).toEqual([]);
  });

  it("leaves out a game of yours that only looks like another by title", () => {
    const doom = rec({ title: "Doom", store: "gog" });
    const twin = shared({ ...doom.game, store: "epic" });
    const { online } = lists([doom], [friendGame("Doom")], [twin]);
    expect(online).toEqual([]);
  });

  it("needs a label that says online: plain Co-op, LAN and split screen stay out", () => {
    const candidates = [
      rec({ title: "Plain", play_modes: ["Co-op"] }),
      rec({ title: "LAN", play_modes: ["LAN Co-op"] }),
      rec({ title: "Couch", play_modes: ["Shared/Split Screen Co-op"] }),
      rec({ title: "Versus", play_modes: ["Online PvP"] }),
    ];
    const { online } = lists(
      candidates,
      candidates.map((c) => friendGame(c.game.title)),
    );
    expect(titles(online)).toEqual(["Versus"]);
  });

  it("borrows the friend's online label only from a confirmed match", () => {
    const confirmed = rec({ title: "Sure", steam_appid: 5, play_modes: ["Co-op"] });
    const tentative = rec({ title: "Maybe", play_modes: ["Co-op"] });
    const { online } = lists(
      [confirmed, tentative],
      [
        friendGame("Sure", { steam_appid: 5, tags: ["Online Co-op"] }),
        friendGame("Maybe", { tags: ["Online Co-op"] }),
      ],
    );
    expect(titles(online)).toEqual(["Sure"]);
    expect(online[0].tags).toEqual(["Co-op", "Online Co-op"]);
  });

  it("lists local games from your library and the whole shelf, friend's copy or not", () => {
    const candidates = [
      rec({ title: "Couch", play_modes: ["Local Co-Op"] }),
      rec({
        title: "On loan",
        store: "shelf",
        ownership: "borrowed",
        play_modes: ["Split Screen"],
      }),
      rec({
        title: "At theirs",
        store: "shelf",
        ownership: "borrowable",
        play_modes: ["Local Multiplayer"],
      }),
      rec({ title: "LAN party", play_modes: ["LAN Co-op"] }),
      rec({ title: "Online only", play_modes: ["Online Co-op"] }),
    ];
    const { local } = lists(candidates, []);
    expect(titles(local)).toEqual(["Couch", "On loan", "At theirs"]);
  });

  it("lists a confirmed match online when only the friend's copy says so", () => {
    const untagged = rec({ title: "Sure", steam_appid: 5, play_modes: [] });
    const { online } = lists(
      [untagged],
      [friendGame("Sure", { steam_appid: 5, tags: ["Online Co-op"] })],
    );
    expect(titles(online)).toEqual(["Sure"]);
    expect(online[0].tags).toEqual(["Online Co-op"]);
  });

  it("keeps your corrected play modes rather than adding the friend's", () => {
    const corrected = rec(
      { title: "Couch only", steam_appid: 7, play_modes: ["Local Co-Op"] },
      true,
    );
    const { online, local } = lists(
      [corrected],
      [friendGame("Couch only", { steam_appid: 7, tags: ["Online Co-op"] })],
    );
    expect(online).toEqual([]);
    expect(titles(local)).toEqual(["Couch only"]);
  });

  it("never offers a shelf disc online, even when the friend has a game of that title", () => {
    const disc = rec({
      title: "Mario Kart Wii",
      store: "shelf",
      ownership: "borrowed",
      play_modes: ["Online Multiplayer", "Local Multiplayer"],
    });
    const { online, local } = playTogether(
      [disc],
      compareLibraries([shared(disc.game)], [friendGame("Mario Kart Wii")]),
    );
    expect(online).toEqual([]);
    expect(titles(local)).toEqual(["Mario Kart Wii"]);
  });
});
