import { getDb, type GameRow } from "../db.js";
import { deriveDifficulty } from "./difficulty.js";
import { isMultiplayer, playModes } from "./playModes.js";

/**
 * Your corrections to what the sources said (session 13), the way
 * `difficulty_override` already worked for difficulty.
 *
 * Each sits in its own `<field>_override` column beside the provider value
 * rather than over it. Enrichment never writes these columns, so a refresh
 * can't undo a correction, and it keeps refreshing the provider value
 * underneath: clearing a correction shows the latest provider value, not the
 * one from the day you made it.
 *
 * Everything that reads a game's facts reads them through here: `effective`
 * for a row in hand, `EFFECTIVE_SQL` in a query. Writers (enrichment, the
 * syncs, the shelf fill, backups) work on the raw row.
 */

export const OVERRIDE_FIELDS = [
  "hltb_main",
  "hltb_extra",
  "hltb_completionist",
  "release_date",
  "genres",
  "tags",
  "play_modes",
] as const;
export type OverrideField = (typeof OVERRIDE_FIELDS)[number];

const LENGTHS = ["hltb_main", "hltb_extra", "hltb_completionist"] as const;
type LengthField = (typeof LENGTHS)[number];
const LISTS = ["genres", "tags", "play_modes"] as const;
type ListField = (typeof LISTS)[number];

export const overrideColumn = (field: OverrideField) => `${field}_override` as const;

/** A correction as the API and the detail view see it: lists parsed, absent when not set. */
export type Overrides = Partial<
  Record<LengthField, number> & { release_date: string } & Record<ListField, string[]>
>;

/** The overridden columns as a query reads them. `games.` so they work inside json_each too. */
export const EFFECTIVE_SQL = {
  hltb_main: "COALESCE(games.hltb_main_override, games.hltb_main)",
  hltb_extra: "COALESCE(games.hltb_extra_override, games.hltb_extra)",
  hltb_completionist: "COALESCE(games.hltb_completionist_override, games.hltb_completionist)",
  release_date: "COALESCE(games.release_date_override, games.release_date)",
  genres: "COALESCE(games.genres_override, games.genres)",
  tags: "COALESCE(games.tags_override, games.tags)",
} as const;

type OverrideColumns = Pick<
  GameRow,
  | "hltb_main_override"
  | "hltb_extra_override"
  | "hltb_completionist_override"
  | "release_date_override"
  | "genres_override"
  | "tags_override"
  | "play_modes_override"
>;

const list = (json: string | null): string[] => {
  if (json == null) return [];
  try {
    const v = JSON.parse(json) as unknown;
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
};

/**
 * The row with your corrections in place of the provider values. The override
 * columns stay on it, so the card can tell a correction from a fetched value.
 * Safe to apply twice.
 */
export function effective<T extends GameRow>(g: T): T {
  return {
    ...g,
    hltb_main: g.hltb_main_override ?? g.hltb_main,
    hltb_extra: g.hltb_extra_override ?? g.hltb_extra,
    hltb_completionist: g.hltb_completionist_override ?? g.hltb_completionist,
    release_date: g.release_date_override ?? g.release_date,
    genres: g.genres_override ?? g.genres,
    tags: g.tags_override ?? g.tags,
  };
}

/**
 * A game's play modes: your corrected list, or what its tags and genres say.
 * Reads the effective tags, so a corrected "Online Co-op" tag counts even
 * without a play-mode correction.
 */
export function gamePlayModes(
  g: Pick<GameRow, "genres" | "tags"> & Partial<OverrideColumns>,
): string[] {
  if (g.play_modes_override != null) return list(g.play_modes_override);
  return playModes([...list(g.tags_override ?? g.tags), ...list(g.genres_override ?? g.genres)]);
}

/** The corrections on a row, for the API. */
export function overridesOf(g: OverrideColumns): Overrides {
  const out: Overrides = {};
  for (const f of LENGTHS) {
    const v = g[`${f}_override`];
    if (v != null) out[f] = v;
  }
  if (g.release_date_override != null) out.release_date = g.release_date_override;
  for (const f of LISTS) {
    const v = g[`${f}_override`];
    if (v != null) out[f] = list(v);
  }
  return out;
}

/** What the sources said, under any correction: the detail view shows both. */
export function providerValues(g: GameRow) {
  return {
    hltb_main: g.hltb_main,
    hltb_extra: g.hltb_extra,
    hltb_completionist: g.hltb_completionist,
    release_date: g.release_date,
    genres: list(g.genres),
    tags: list(g.tags),
    play_modes: playModes([...list(g.tags), ...list(g.genres)]),
  };
}

/**
 * Longer than any game HowLongToBeat lists by a wide margin, and the same
 * ceiling the Library's length filter clamps to (routes/library.ts).
 */
const MAX_HOURS = 1000;
/** The enrichment cap (MAX_TAGS in lib/enrich.ts), so a correction can't hold more than a fetch. */
export const MAX_LIST_ENTRIES = 30;
/** Long enough for "Massively Multiplayer Online (MMO)", short enough to stay a label. */
const MAX_LABEL_CHARS = 60;
/** The first commercial video games are from the early 1970s; 1950 leaves room for oddities. */
const EARLIEST_RELEASE = "1950-01-01";

export class OverrideError extends Error {}

/** One list entry per label however it's capitalised, the first spelling kept. */
function cleanList(field: ListField, value: unknown): string[] {
  if (!Array.isArray(value) || value.some((v) => typeof v !== "string")) {
    throw new OverrideError(`${field} must be a list of text labels or null`);
  }
  const out = new Map<string, string>();
  for (const raw of value as string[]) {
    const label = raw.trim().replace(/\s+/g, " ");
    if (!label) continue;
    if (label.length > MAX_LABEL_CHARS) {
      throw new OverrideError(
        `${field}: "${label.slice(0, 20)}…" is longer than ${MAX_LABEL_CHARS} characters`,
      );
    }
    // A play mode nothing recognises would be a correction no filter reads.
    if (field === "play_modes" && !isMultiplayer(label)) {
      throw new OverrideError(`"${label}" isn't a play mode the co-op filters know`);
    }
    if (!out.has(label.toLowerCase())) out.set(label.toLowerCase(), label);
  }
  if (out.size > MAX_LIST_ENTRIES) {
    throw new OverrideError(`${field} can hold at most ${MAX_LIST_ENTRIES} entries`);
  }
  return [...out.values()];
}

/**
 * A correction as it's stored, checked. `null` clears it. Throws an
 * OverrideError with a message fit for the person who typed it.
 */
export function parseOverride(field: OverrideField, value: unknown): string | number | null {
  if (value === null) return null;
  if ((LENGTHS as readonly string[]).includes(field)) {
    // Rounded to HowLongToBeat's own precision first, then checked: the
    // stored value is what a backup carries and a restore checks again, so
    // 0.01 rounding to 0 has to be refused here, not after it's saved.
    const hours = typeof value === "number" ? Math.round(value * 10) / 10 : Number.NaN;
    if (!Number.isFinite(hours) || hours <= 0 || hours > MAX_HOURS) {
      throw new OverrideError(`${field} must be a number of hours from 0.1 and up to ${MAX_HOURS}`);
    }
    return hours;
  }
  if (field === "release_date") {
    const ok =
      typeof value === "string" &&
      /^\d{4}-\d{2}-\d{2}$/.test(value) &&
      // Round-tripping catches 2024-02-30, which Date.parse would roll over.
      !Number.isNaN(Date.parse(value)) &&
      new Date(value).toISOString().slice(0, 10) === value;
    if (!ok) throw new OverrideError("release_date must be a date written YYYY-MM-DD");
    // Announced games have future dates, so only the far side is bounded.
    if (value < EARLIEST_RELEASE) {
      throw new OverrideError(`release_date can't be before ${EARLIEST_RELEASE}`);
    }
    return value;
  }
  return JSON.stringify(cleanList(field as ListField, value));
}

/**
 * Difficulty is worked out from genres and tags when a game is enriched and
 * stored, so that filters and sorting can read it in SQL. When a correction
 * changes the lists it was worked out from, it's worked out again from what
 * the game now says.
 */
export function rederiveDifficulty(gameId: number): void {
  const db = getDb();
  const g = db
    .prepare("SELECT genres, tags, genres_override, tags_override FROM games WHERE id = ?")
    .get(gameId) as
    Pick<GameRow, "genres" | "tags" | "genres_override" | "tags_override"> | undefined;
  if (!g) return;
  const difficulty = deriveDifficulty(
    list(g.genres_override ?? g.genres),
    list(g.tags_override ?? g.tags),
  );
  db.prepare("UPDATE games SET difficulty = ? WHERE id = ?").run(difficulty, gameId);
}

/**
 * Set or clear corrections on one game. Every field is checked before any is
 * written, so a bad value in the request changes nothing.
 */
export function setOverrides(gameId: number, patch: Record<string, unknown>): void {
  const fields = Object.keys(patch);
  if (!fields.length) throw new OverrideError("nothing to correct");
  const unknown = fields.filter((f) => !(OVERRIDE_FIELDS as readonly string[]).includes(f));
  if (unknown.length) throw new OverrideError(`can't correct ${unknown.join(", ")}`);
  const values = Object.fromEntries(
    (fields as OverrideField[]).map((f) => [overrideColumn(f), parseOverride(f, patch[f])]),
  );
  const db = getDb();
  db.transaction(() => {
    db.prepare(
      `UPDATE games SET ${Object.keys(values)
        .map((c) => `${c} = @${c}`)
        .join(", ")} WHERE id = @id`,
    ).run({ ...values, id: gameId });
    if ("genres" in patch || "tags" in patch) rederiveDifficulty(gameId);
  })();
}

/** What every game the API sends carries about corrections. */
export function correctionsForApi(g: GameRow) {
  return { overrides: overridesOf(g), play_modes: gamePlayModes(g) };
}
