import { describe, it, expect } from "vitest";
import { parseLibrary, compareLibraries, type SharedGame } from "./comparison";
const game = (
  title: string,
  steam_appid: number | null = null,
  epic_app_name: string | null = null,
) => ({
  title,
  steam_appid,
  epic_app_name,
  store: "steam" as const,
  release_year: null,
  tags: [],
  coop: [],
});
const file = (games: unknown[]) => JSON.stringify({ kind: "whatgamesnext-library", games });

it("matches renamed games by either store ID and doesn't count a dual-store game twice", () => {
  const mine = [game("A", 1, "a"), game("B", null, "b")];
  const theirs = [game("New A", 1, "a"), game("New B", null, "b")];
  const result = compareLibraries(mine, theirs);
  expect(result.confirmed.map((p) => p.mine.title)).toEqual(["A", "B"]);
  expect(result.possible).toHaveLength(0);
});
it("keeps unique cross-store titles tentative, and rejects contradictory IDs or years", () => {
  const mine = [game("Portal II", 1), game("Doom", 2), { ...game("Prey"), release_year: 2006 }];
  const result = compareLibraries(mine, [
    game("Portal 2", null, "portal"),
    game("Doom", 3),
    { ...game("Prey"), release_year: 2017 },
  ]);
  expect(result.confirmed).toHaveLength(0);
  expect(result.possible.map((p) => p.mine.title)).toEqual(["Portal II"]);
});
it("doesn't guess across duplicate titles, duplicate IDs or split identities in either library", () => {
  for (const [a, b] of [
    [[game("Doom", 1), game("Doom", 2)], [game("Doom")]],
    [[game("A", 1), game("B", 1)], [game("A", 1)]],
    [[game("A", 1), game("B", null, "b")], [game("A", 1, "b")]],
    [[game("A", 1, "a")], [game("A", 1, "other")]],
  ]) {
    for (const [mine, theirs] of [
      [a, b],
      [b, a],
    ]) {
      const result = compareLibraries(mine, theirs);
      expect(result.confirmed).toHaveLength(0);
      expect(result.possible).toHaveLength(0);
    }
  }
});
it("doesn't reuse a game matched by ID in the title pass", () => {
  const result = compareLibraries([game("Old", 1), game("New")], [game("New", 1)]);
  expect(result.confirmed).toHaveLength(1);
  expect(result.possible).toHaveLength(0);
});
it("reads JSON and multiline CSV, discarding private fields", () => {
  const json = parseLibrary(
    file([{ ...game("A", 620), notes: "private", status: "finished", tags: ["Co-op"] }]),
  );
  expect(JSON.stringify(json)).not.toMatch(/private|finished/);
  const csv =
    'title,store,steam_appid,epic_app_name,release_year,hours_played,tags,genres,notes\r\n"A, B",steam,620,,2011,35,Co-op; Puzzle,Adventure,"line one\nline two"';
  expect(parseLibrary(csv)).toEqual([
    { ...game("A, B", 620), release_year: 2011, tags: ["Co-op"], coop: [] },
  ]);
  expect(compareLibraries(json, parseLibrary(csv)).confirmed).toHaveLength(1);
});
it("rejects backups, invalid identifiers, unrelated CSV and broken files", () => {
  for (const data of [
    "{",
    "title,notes\nA,test",
    '{"kind":"whatgamesnext-backup","games":[]}',
    file([null]),
    file([{ ...game("A"), steam_appid: -1 }]),
    file([{ ...game("A"), steam_appid: "1" }]),
    file([{ ...game("A"), tags: "Co-op" }]),
  ])
    expect(() => parseLibrary(data)).toThrow();
  expect(parseLibrary(file([]))).toEqual([]);
});
it("doesn't trust a game whose ID another game in the same file also claims", () => {
  // Friend's A and B both say Steam 1. A also has a unique Epic ID and B a
  // unique title, and neither may be used to slip past the duplicate.
  for (const [mine, theirs] of [
    [
      [game("A", null, "a"), game("B")],
      [game("A", 1, "a"), game("B", 1)],
    ],
    [
      [game("A", 1, "a"), game("B", 1)],
      [game("A", null, "a"), game("B")],
    ],
  ]) {
    const result = compareLibraries(mine, theirs);
    expect(result.confirmed).toHaveLength(0);
    expect(result.possible).toHaveLength(0);
    expect(result.skipped).toHaveLength(2);
  }
});
it("reads IGDB's and Steam's long names for MMOs as multiplayer", () => {
  const [g] = parseLibrary(
    file([
      {
        ...game("EVE"),
        tags: ["Massively Multiplayer Online (MMO)"],
        genres: ["Massively Multiplayer"],
      },
    ]),
  );
  expect(g.tags).toEqual(["Massively Multiplayer Online (MMO)", "Massively Multiplayer"]);
});
it("reads an export's play modes, corrections included, over its tags", () => {
  const [corrected, older] = parseLibrary(
    file([
      // You corrected a store's wrong co-op tag: the play modes say single-player.
      { ...game("Hades", 1), tags: ["Co-op"], genres: [], play_modes: [] },
      // An export from before session 13 has only tags to go on.
      { ...game("Portal 2", 2), tags: ["Co-op"], genres: [] },
    ]),
  );
  expect(corrected.tags).toEqual([]);
  expect(older.tags).toEqual(["Co-op"]);

  const csv = [
    "title,store,steam_appid,epic_app_name,hours_played,tags,genres,release_year,play_modes",
    "Hades,steam,1,,0,Action; Co-op,,2020,Local Co-op",
  ].join("\n");
  expect(parseLibrary(csv)[0].tags).toEqual(["Local Co-op"]);
});

it("splits co-op into online and local only where a label says so", () => {
  const [online, split, plain, both, versus] = parseLibrary(
    file([
      { ...game("Deep Rock"), tags: ["Online Co-Op"] },
      // Split screen alone is local, but could be versus: not local co-op.
      { ...game("Split"), tags: ["Split Screen", "Co-op"] },
      { ...game("Plain"), tags: ["Co-op"] },
      { ...game("Both"), tags: ["Online Co-op", "Shared/Split Screen Co-op"] },
      { ...game("Versus"), tags: ["Online PvP"] },
    ]),
  );
  expect(online.coop).toEqual(["online"]);
  expect(split.coop).toEqual([]);
  expect(plain.coop).toEqual([]);
  expect(both.coop).toEqual(["online", "local"]);
  expect(versus.coop).toEqual([]);
});

it("takes a version 2 Friends file's split, and still loads one without it", () => {
  const [sent, older] = parseLibrary(
    JSON.stringify({
      kind: "whatgamesnext-library",
      version: 2,
      games: [
        // The sender's app read a label this one doesn't know; its split still counts.
        { ...game("Sent"), tags: ["Co-op"], coop: ["local"] },
        { ...game("Older"), tags: ["Local Co-op"] },
      ],
    }),
  );
  expect(sent.coop).toEqual(["local"]);
  // Its tags say so too, so badges and the broader filters agree (review of #35).
  expect(sent.tags).toEqual(["Co-op", "Local Co-op"]);
  expect(older.coop).toEqual(["local"]);
  expect(() => parseLibrary(file([{ ...game("Bad"), coop: ["lan"] }]))).toThrow();
});

describe("skipped matches", () => {
  const reasons = (mine: SharedGame[], theirs: SharedGame[]) =>
    compareLibraries(mine, theirs).skipped.map((s) => [
      s.mine.title,
      s.reason,
      s.candidates.map((c) => c.title),
    ]);

  it("say which of the friend's games an ambiguous title could be", () => {
    const year = (y: number) => ({ ...game("Doom"), release_year: y });
    expect(reasons([game("Doom")], [year(1993), year(2016)])).toEqual([
      ["Doom", "Your friend has more than one game with this title.", ["Doom", "Doom"]],
    ]);
    expect(reasons([game("Doom"), game("DOOM")], [game("Doom")])).toEqual([
      ["Doom", "You have more than one game with this title.", ["Doom"]],
      ["DOOM", "You have more than one game with this title.", ["Doom"]],
    ]);
  });

  it("name the store IDs that conflict", () => {
    expect(reasons([game("Doom", 2)], [game("Doom", 3)])).toEqual([
      ["Doom", "Store IDs disagree: Steam app 2 here, 3 in your friend’s file.", ["Doom"]],
    ]);
    expect(reasons([game("A", 1)], [game("A", 1), game("B", 1)])).toEqual([
      ["A", "Its store IDs point to more than one game in your friend’s file.", ["A", "B"]],
    ]);
    expect(reasons([game("A", null, "a")], [game("A", 1, "a"), game("B", 1)])).toEqual([
      ["A", "Another game in your friend’s file also has Steam app 1.", ["A", "B"]],
    ]);
    expect(reasons([game("A", 1), game("B", 1)], [game("A", 1)])).toEqual([
      ["A", "Another game in your library also has Steam app 1.", ["A"]],
      ["B", "Another game in your library also has Steam app 1.", ["A"]],
    ]);
    expect(reasons([game("Old", 1), game("New", null, "n")], [game("New", 1)])).toEqual([
      ["New", "Your friend’s game with this title matches “Old” by store ID.", ["New"]],
    ]);
  });

  it("give every skipped row a reason, and leave out games in only one library", () => {
    const mine = [game("Only mine", 9), game("Doom", 2), { ...game("Prey"), release_year: 2006 }];
    const theirs = [
      game("Only theirs", 8),
      game("Doom", 3),
      { ...game("Prey"), release_year: 2017 },
    ];
    const { skipped } = compareLibraries(mine, theirs);
    expect(skipped.map((s) => s.mine.title)).toEqual(["Doom", "Prey"]);
    expect(skipped.every((s) => s.reason && s.candidates.length)).toBe(true);
    expect(skipped[1].reason).toBe("Release years differ: 2006 here, 2017 in your friend’s file.");
  });
});

it("adds no label when the sender's split is already in its tags", () => {
  const [g] = parseLibrary(
    JSON.stringify({
      kind: "whatgamesnext-library",
      version: 2,
      games: [
        {
          ...game("Both"),
          tags: ["Online Co-Op", "Shared/Split Screen Co-op"],
          coop: ["online", "local"],
        },
      ],
    }),
  );
  expect(g.tags).toEqual(["Online Co-Op", "Shared/Split Screen Co-op"]);
  expect(g.coop).toEqual(["online", "local"]);
});
