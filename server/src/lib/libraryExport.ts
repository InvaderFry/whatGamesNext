import { getDb, type GameRow } from "../db.js";
import { effectiveRating } from "./score.js";
import { toCsvLine } from "./import.js";
import { OWN_GAMES_SQL } from "./library.js";
import { effective, gamePlayModes } from "./overrides.js";

/**
 * The whole library, for reading somewhere else: a spreadsheet, a friend
 * comparing what you both own, or an AI chat asked what to play next.
 *
 * This is not the backup (`lib/backup.ts`). A backup carries only what you
 * wrote, because everything else comes back by re-syncing; this carries what
 * a reader needs to judge a game — lengths, ratings, genres, tags — and it
 * can't be restored from. It says so in `kind`, and the restore refuses it.
 */

export const LIBRARY_KIND = "whatgamesnext-library";

export interface ExportOptions {
  /** Only unplayed and playing games: what's still up for "what next". */
  unfinishedOnly?: boolean;
  /**
   * Notes can be personal, and this file is made to be handed to someone else,
   * so they stay out unless asked for.
   */
  includeNotes?: boolean;
}

export interface ExportGame {
  title: string;
  store: GameRow["store"];
  /**
   * Store ids, so two exports can be compared game by game rather than by
   * title, which goes wrong for DOOM (1993) and DOOM (2016). Not personal:
   * they identify the game, not you.
   */
  steam_appid: number | null;
  epic_app_name: string | null;
  status: GameRow["status"];
  hours_played: number;
  /** HowLongToBeat main story, in hours. */
  length_hours: number | null;
  /** Best critic/player rating, 0–100 — your own score is kept apart. */
  rating: number | null;
  steam_review_pct: number | null;
  /** Your own 1–10 score. */
  my_score: number | null;
  /** 1–5, your override where you set one. */
  difficulty: number | null;
  release_year: number | null;
  genres: string[];
  tags: string[];
  /**
   * Multiplayer and co-op modes: your correction, or what the tags and genres
   * say. A friend comparing libraries reads this rather than working it out
   * again from tags your correction overrules.
   */
  play_modes: string[];
  /**
   * The play modes are your correction rather than read from tags, so an
   * empty list means "single-player", not "unknown". Left out of the CSV.
   */
  play_modes_corrected: boolean;
  shortlist_position: number | null;
  notes: string | null;
}

export interface LibraryExport {
  kind: typeof LIBRARY_KIND;
  exportedAt: string;
  options: Required<ExportOptions>;
  games: ExportGame[];
}

function parseList(json: string): string[] {
  try {
    const parsed: unknown = JSON.parse(json);
    return Array.isArray(parsed) ? parsed.map(String) : [];
  } catch {
    return [];
  }
}

const round1 = (n: number) => Math.round(n * 10) / 10;

export function exportLibrary(options: ExportOptions = {}): LibraryExport {
  const opts: Required<ExportOptions> = {
    unfinishedOnly: options.unfinishedOnly ?? false,
    includeNotes: options.includeNotes ?? false,
  };
  // Hidden games are the ones you asked never to see suggested; handing them
  // to an AI asked for suggestions would undo that.
  // Shelf games are left out, borrowed or not: they're a list of what your
  // friend owns, and this file is for sharing. Session 9's comparison relies
  // on an export holding only your own games.
  const where = ["hidden = 0", OWN_GAMES_SQL];
  if (opts.unfinishedOnly) where.push("status IN ('unplayed', 'playing')");
  const rows = (
    getDb()
      .prepare(`SELECT * FROM games WHERE ${where.join(" AND ")} ORDER BY title COLLATE NOCASE`)
      .all() as GameRow[]
  ).map(effective);

  const games = rows.map((g): ExportGame => {
    const year = g.release_date ? Number(g.release_date.slice(0, 4)) : NaN;
    // effectiveRating prefers your own score; this column is everyone else's,
    // so a reader can see where you and the critics disagree.
    const rating = effectiveRating({ ...g, personal_rating: null });
    return {
      title: g.title,
      store: g.store,
      steam_appid: g.steam_appid,
      epic_app_name: g.epic_app_name,
      status: g.status,
      hours_played: round1(g.playtime_minutes / 60),
      length_hours: g.hltb_main != null ? round1(g.hltb_main) : null,
      rating: rating != null ? Math.round(rating) : null,
      steam_review_pct: g.steam_review_pct,
      my_score: g.personal_rating,
      difficulty: g.difficulty_override ?? g.difficulty,
      release_year: Number.isFinite(year) ? year : null,
      genres: parseList(g.genres),
      tags: parseList(g.tags),
      play_modes: gamePlayModes(g),
      play_modes_corrected: g.play_modes_override != null,
      shortlist_position: g.queue_position,
      notes: opts.includeNotes ? g.notes : null,
    };
  });
  return { kind: LIBRARY_KIND, exportedAt: new Date().toISOString(), options: opts, games };
}

// The correction flag stays out: play_modes already says what a spreadsheet needs.
const CSV_COLUMNS: Exclude<keyof ExportGame, "play_modes_corrected">[] = [
  "title",
  "store",
  "steam_appid",
  "epic_app_name",
  "status",
  "hours_played",
  "length_hours",
  "rating",
  "steam_review_pct",
  "my_score",
  "difficulty",
  "release_year",
  "genres",
  "tags",
  "play_modes",
  "shortlist_position",
  "notes",
];

/**
 * A spreadsheet reads a cell starting with one of these as a formula, so a
 * note like `=HYPERLINK(...)` would run when a friend opens the file. A leading
 * apostrophe makes it plain text again (OWASP's advice for CSV injection).
 */
const FORMULA_START = /^[=+\-@\t\r]/;

export function neutralizeFormula(text: string): string {
  return FORMULA_START.test(text) ? `'${text}` : text;
}

/**
 * Every column, every tag. Lists are joined with "; " so they stay one cell.
 *
 * Text is made formula-safe here and not in `toCsvLine`, which the backup
 * shares: a backup has to round-trip exactly, and this file is never read back.
 */
export function toLibraryCsv(data: LibraryExport): string {
  const columns = data.options.includeNotes
    ? CSV_COLUMNS
    : CSV_COLUMNS.filter((c) => c !== "notes");
  const rows = data.games.map((g) =>
    toCsvLine(
      columns.map((c) => {
        const v = g[c];
        // Only a cell's first character makes it a formula, so a list is
        // joined first and checked once — not given an apostrophe per item.
        const text = Array.isArray(v) ? v.join("; ") : v;
        return typeof text === "string" ? neutralizeFormula(text) : text;
      }),
    ),
  );
  return [columns.join(","), ...rows].join("\n") + "\n";
}

/**
 * Tags a friend or an AI most needs when the question is "what can we play
 * together" — kept ahead of the rest when the list is trimmed.
 */
const MULTIPLAYER_TAG = /co-?op|multi-?player|split.?screen|pvp|\bmmo|battle royale/i;

/** Enrichment keeps up to 30 tags a game; past a handful they cost a lot and say little. */
export const MARKDOWN_MAX_TAGS = 8;

export function pickTags(tags: string[], max = MARKDOWN_MAX_TAGS): string[] {
  const multi = tags.filter((t) => MULTIPLAYER_TAG.test(t));
  const rest = tags.filter((t) => !MULTIPLAYER_TAG.test(t));
  return [...multi, ...rest].slice(0, max);
}

/**
 * A game's play modes for the AI. Empty is blank (unknown) unless you
 * corrected it to none, which is a fact worth stating.
 */
function modesCell(g: ExportGame): string {
  if (g.play_modes.length) return g.play_modes.join(", ");
  return g.play_modes_corrected ? "single-player" : "";
}

/**
 * A cell can't hold a pipe or a line break without breaking the table. A bare
 * \r counts: Markdown ends a line at \r, \n or \r\n alike.
 */
export function cell(value: string | number | null): string {
  if (value == null || value === "") return "";
  return String(value)
    .replace(/[\r\n]+/g, " ")
    .replace(/\|/g, "\\|")
    .trim();
}

/**
 * A compact table with a short preamble saying what each column means, ready
 * to paste into an AI chat. Compact matters: a few hundred games is already a
 * lot of text, so empty values are blank rather than "n/a", and tags are cut.
 */
export function toLibraryMarkdown(data: LibraryExport): string {
  const { includeNotes, unfinishedOnly } = data.options;
  const date = data.exportedAt.slice(0, 10);
  const lines = [
    `# My game library (${data.games.length} game${data.games.length === 1 ? "" : "s"}, exported ${date})`,
    "",
    unfinishedOnly
      ? "Only games I haven't finished or dropped are listed."
      : "Every game I own that I haven't hidden.",
    "",
    "Columns:",
    "- **Status**: unplayed, playing, finished, or abandoned (I dropped it).",
    "- **Played**: hours I've played. **Length**: HowLongToBeat main-story hours.",
    "- **Rating**: critic/player rating, 0–100. **Mine**: my own score, 1–10.",
    "- **Diff**: estimated difficulty, 1 (easy) to 5 (very hard).",
    "- **Next**: my position on my 'play next' shortlist, if it's on it.",
    '- **Modes**: multiplayer and co-op modes. "single-player" means I\'ve checked it has none.',
    `- **Tags**: up to ${MARKDOWN_MAX_TAGS} per game, multiplayer and co-op tags first.`,
    "- Where Modes and Tags disagree, Modes is right: I corrected it by hand.",
    "- A blank cell means unknown.",
    "",
  ];
  const header = [
    "Title",
    "Status",
    "Played",
    "Length",
    "Rating",
    "Mine",
    "Diff",
    "Year",
    "Next",
    "Genres",
    "Modes",
    "Tags",
  ];
  if (includeNotes) header.push("Notes");
  lines.push(`| ${header.join(" | ")} |`, `|${header.map(() => "---").join("|")}|`);
  for (const g of data.games) {
    const cells = [
      g.title,
      g.status,
      g.hours_played,
      g.length_hours,
      g.rating,
      g.my_score,
      g.difficulty,
      g.release_year,
      g.shortlist_position,
      g.genres.join(", "),
      modesCell(g),
      // A corrected game's multiplayer tags are what the correction overruled.
      pickTags(
        g.play_modes_corrected ? g.tags.filter((t) => !MULTIPLAYER_TAG.test(t)) : g.tags,
      ).join(", "),
    ];
    if (includeNotes) cells.push(g.notes);
    lines.push(`| ${cells.map(cell).join(" | ")} |`);
  }
  return lines.join("\n") + "\n";
}
