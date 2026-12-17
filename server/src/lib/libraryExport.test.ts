import { beforeEach, describe, expect, it } from "vitest";
import Database from "better-sqlite3";
import request from "supertest";
import { setDbForTests, getDb } from "../db.js";
import { createApp } from "../app.js";
import {
  exportLibrary,
  pickTags,
  toLibraryCsv,
  toLibraryMarkdown,
  MARKDOWN_MAX_TAGS,
  neutralizeFormula,
  cell,
} from "./libraryExport.js";
import { splitCsvLine, splitCsvRecords } from "./import.js";

beforeEach(() => {
  setDbForTests(new Database(":memory:"));
});

interface Seed {
  title: string;
  status?: string;
  hidden?: 0 | 1;
  playtime_minutes?: number;
  hltb_main?: number | null;
  metacritic?: number | null;
  steam_review_pct?: number | null;
  personal_rating?: number | null;
  difficulty?: number | null;
  difficulty_override?: number | null;
  release_date?: string | null;
  genres?: string[];
  tags?: string[];
  queue_position?: number | null;
  notes?: string | null;
}

function seed(games: Seed[]) {
  const insert = getDb().prepare(`
    INSERT INTO games (title, normalized_title, store, status, hidden, playtime_minutes, hltb_main,
      metacritic, steam_review_pct, personal_rating, difficulty, difficulty_override,
      release_date, genres, tags, queue_position, notes)
    VALUES (@title, @norm, 'steam', @status, @hidden, @playtime_minutes, @hltb_main,
      @metacritic, @steam_review_pct, @personal_rating, @difficulty, @difficulty_override,
      @release_date, @genres, @tags, @queue_position, @notes)
  `);
  for (const g of games) {
    insert.run({
      title: g.title,
      norm: g.title.toLowerCase(),
      status: g.status ?? "unplayed",
      hidden: g.hidden ?? 0,
      playtime_minutes: g.playtime_minutes ?? 0,
      hltb_main: g.hltb_main ?? null,
      metacritic: g.metacritic ?? null,
      steam_review_pct: g.steam_review_pct ?? null,
      personal_rating: g.personal_rating ?? null,
      difficulty: g.difficulty ?? null,
      difficulty_override: g.difficulty_override ?? null,
      release_date: g.release_date ?? null,
      genres: JSON.stringify(g.genres ?? []),
      tags: JSON.stringify(g.tags ?? []),
      queue_position: g.queue_position ?? null,
      notes: g.notes ?? null,
    });
  }
}

describe("exportLibrary", () => {
  it("includes every visible game with what a reader needs to judge it", () => {
    seed([
      {
        title: "Hades",
        status: "playing",
        playtime_minutes: 754,
        hltb_main: 22.46,
        metacritic: 93,
        steam_review_pct: 98,
        personal_rating: 9,
        difficulty: 3,
        difficulty_override: 4,
        release_date: "2020-09-17",
        genres: ["Roguelike"],
        tags: ["Action", "Co-op"],
        queue_position: 1,
        notes: "dad of boet",
      },
      { title: "Untouched" },
    ]);
    const [hades, untouched] = exportLibrary({ includeNotes: true }).games;
    expect(hades).toEqual({
      title: "Hades",
      store: "steam",
      steam_appid: null,
      epic_app_name: null,
      status: "playing",
      hours_played: 12.6,
      length_hours: 22.5,
      // The critics' number, not the 90 your own 9 would make it.
      rating: 93,
      steam_review_pct: 98,
      my_score: 9,
      difficulty: 4,
      release_year: 2020,
      genres: ["Roguelike"],
      tags: ["Action", "Co-op"],
      play_modes: ["Co-op"],
      play_modes_corrected: false,
      shortlist_position: 1,
      notes: "dad of boet",
    });
    expect(untouched).toMatchObject({ rating: null, length_hours: null, release_year: null });
  });

  it("leaves out hidden games, and finished or dropped ones when asked", () => {
    seed([
      { title: "A", status: "unplayed" },
      { title: "B", status: "playing" },
      { title: "C", status: "finished" },
      { title: "D", status: "abandoned" },
      { title: "E", hidden: 1 },
    ]);
    expect(exportLibrary().games.map((g) => g.title)).toEqual(["A", "B", "C", "D"]);
    expect(exportLibrary({ unfinishedOnly: true }).games.map((g) => g.title)).toEqual(["A", "B"]);
  });

  it("leaves notes out unless they're asked for", () => {
    seed([{ title: "A", notes: "private" }]);
    // The file is made to be handed to someone else; notes can be personal.
    expect(exportLibrary().options.includeNotes).toBe(false);
    const data = exportLibrary();
    expect(data.games[0].notes).toBeNull();
    expect(toLibraryCsv(data)).not.toContain("notes");
    expect(toLibraryMarkdown(data)).not.toContain("Notes");
  });
});

describe("toLibraryCsv", () => {
  it("keeps lists and awkward notes in one cell each", () => {
    seed([{ title: "A", tags: ["Co-op", "Funny"], notes: 'stuck, "the swamp"\nretry' }]);
    const csv = toLibraryCsv(exportLibrary({ includeNotes: true }));
    const records = splitCsvRecords(csv.trim());
    expect(records).toHaveLength(2);
    const header = splitCsvLine(records[0]);
    const row = splitCsvLine(records[1]);
    expect(row[header.indexOf("tags")]).toBe("Co-op; Funny");
    expect(row[header.indexOf("notes")]).toBe('stuck, "the swamp"\nretry');
  });
  it("stops a spreadsheet reading titles, tags or notes as formulas", () => {
    seed([
      {
        title: '=HYPERLINK("http://evil","click")',
        tags: ["+cmd", "Co-op"],
        genres: ["Co-op", "+Mode"],
        notes: "@SUM(A1)",
      },
    ]);
    const records = splitCsvRecords(toLibraryCsv(exportLibrary({ includeNotes: true })).trim());
    const header = splitCsvLine(records[0]);
    const row = splitCsvLine(records[1]);
    expect(row[header.indexOf("title")]).toBe('\'=HYPERLINK("http://evil","click")');
    expect(row[header.indexOf("tags")]).toBe("'+cmd; Co-op");
    // Only the start of a cell matters; mid-cell items are left as they are.
    expect(row[header.indexOf("genres")]).toBe("Co-op; +Mode");
    expect(row[header.indexOf("notes")]).toBe("'@SUM(A1)");
  });

  it("leaves ordinary text and numbers alone", () => {
    for (const start of ["=", "+", "-", "@", "\t", "\r"]) {
      expect(neutralizeFormula(`${start}x`)).toBe(`'${start}x`);
    }
    expect(neutralizeFormula("Hades")).toBe("Hades");
    expect(neutralizeFormula("Half-Life 2")).toBe("Half-Life 2");
  });
});

describe("toLibraryMarkdown", () => {
  it("explains its columns and keeps every row on one line", () => {
    seed([{ title: "Pipe | Dream", notes: "line one\nline two" }]);
    const md = toLibraryMarkdown(exportLibrary({ includeNotes: true }));
    expect(md).toContain("# My game library (1 game,");
    expect(md).toContain("**Length**: HowLongToBeat");
    const row = md.split("\n").find((l) => l.startsWith("| Pipe"));
    expect(row).toBe(
      "| Pipe \\| Dream | unplayed | 0 |  |  |  |  |  |  |  |  |  | line one line two |",
    );
  });

  it("puts multiplayer tags first when it trims the list", () => {
    const tags = ["A", "B", "C", "D", "E", "F", "G", "H", "Online Co-op", "Split Screen"];
    const picked = pickTags(tags);
    expect(picked).toHaveLength(MARKDOWN_MAX_TAGS);
    expect(picked.slice(0, 2)).toEqual(["Online Co-op", "Split Screen"]);
  });

  it("states corrected play modes, and drops the multiplayer tags they overrule", () => {
    seed([
      { title: "Solo", tags: ["Online Co-op", "Roguelike"] },
      { title: "Duo", tags: ["Roguelike"] },
      { title: "Unknown", tags: ["Roguelike"] },
    ]);
    getDb().exec(`UPDATE games SET play_modes_override = '[]' WHERE title = 'Solo'`);
    getDb().exec(`UPDATE games SET play_modes_override = '["Local Co-op"]' WHERE title = 'Duo'`);
    const md = toLibraryMarkdown(exportLibrary());
    const row = (title: string) => md.split("\n").find((l) => l.startsWith(`| ${title} |`));
    expect(row("Solo")).toContain("| single-player | Roguelike |");
    expect(row("Solo")).not.toContain("Online Co-op");
    expect(row("Duo")).toContain("| Local Co-op | Roguelike |");
    // Never corrected and no multiplayer tags: unknown, so blank.
    expect(row("Unknown")).toContain("|  | Roguelike |");
  });

  it("keeps a row on one line whatever line endings a note uses", () => {
    expect(cell("a\rb\nc\r\nd\n\re")).toBe("a b c d e");
  });
});

describe("GET /api/library-export", () => {
  it("serves each format, as a download when asked", async () => {
    seed([{ title: "A" }]);
    const app = createApp();
    const csv = await request(app).get("/api/library-export?format=csv&download=1");
    expect(csv.status).toBe(200);
    expect(csv.headers["content-type"]).toMatch(/text\/csv/);
    expect(csv.headers["content-disposition"]).toMatch(
      /attachment; filename="whatgamesnext-library-\d{4}-\d{2}-\d{2}\.csv"/,
    );
    const md = await request(app).get("/api/library-export?format=md");
    expect(md.headers["content-disposition"]).toBeUndefined();
    expect(md.text).toContain("| A | unplayed |");
    const json = await request(app).get("/api/library-export?format=json&unfinished=1&notes=1");
    expect(JSON.parse(json.text).options).toEqual({ unfinishedOnly: true, includeNotes: true });
    const bare = await request(app).get("/api/library-export?format=json");
    expect(JSON.parse(bare.text).options.includeNotes).toBe(false);
  });

  it("refuses an unknown format", async () => {
    const res = await request(createApp()).get("/api/library-export?format=xml");
    expect(res.status).toBe(400);
  });
});

it("shares visible game identity and play modes without personal fields, even with notes requested", async () => {
  seed([
    { title: "Secret", hidden: 1 },
    {
      title: "Portal 2",
      notes: "private",
      personal_rating: 9,
      playtime_minutes: 90,
      tags: ["Puzzle", "Online Co-op"],
      release_date: "2011-04-19",
    },
  ]);
  getDb().exec("UPDATE games SET steam_appid=620 WHERE title='Portal 2'");
  const response = await request(createApp())
    .get("/api/library-export?format=json&comparison=1&notes=1&download=1")
    .expect(200);
  expect(response.body.kind).toBe("whatgamesnext-library");
  expect(response.body.version).toBe(2);
  expect(response.body.games).toEqual([
    {
      title: "Portal 2",
      store: "steam",
      steam_appid: 620,
      epic_app_name: null,
      release_year: 2011,
      tags: ["Online Co-op"],
      coop: ["online"],
    },
  ]);
  expect(response.headers["content-disposition"]).toContain("friends");
});
