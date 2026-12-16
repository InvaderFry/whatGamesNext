import { getDb } from "../db.js";
import { PLATFORM_FILTERS, type PlatformFilter } from "./library.js";
import { MOODS, type Mood } from "./mood.js";
import { DEFAULT_WEIGHTS, RECOMMEND_MODES, type RecommendMode, type Weights } from "./score.js";
import { TIME_MODES, type TimeMode } from "./time.js";

/**
 * Saved recommendation configurations: everything the Recommend page's
 * controls hold, under a name. Feedback (snoozes, Never, More/Less like this)
 * is per game and applies under every preset already, so it isn't saved here.
 *
 * Kept in the database rather than the browser so a backup carries them
 * (see backup.ts); a library export, for sharing, never does.
 */
export interface PresetConfig {
  mode: RecommendMode;
  timeMode: TimeMode;
  /** Hours, read per `timeMode`; null when it has no budget (Start something new). */
  budget: number | null;
  weights: Weights;
  /** Empty means no filter, as the page's "All genres" option sends. */
  genre: string;
  tag: string;
  maxDifficulty: number | null;
  mood: Mood | null;
  /** Empty means any platform, as the page's "Any platform" option sends. */
  platform: PlatformFilter | "";
  /** Offer borrowable games from the borrowed shelf too. Off unless asked for. */
  includeShelf: boolean;
}

export interface Preset {
  name: string;
  builtin: boolean;
  config: PresetConfig;
}

const DEFAULT_CONFIG: PresetConfig = {
  mode: "play-next",
  timeMode: "finish-within",
  budget: null,
  weights: DEFAULT_WEIGHTS,
  genre: "",
  tag: "",
  maxDifficulty: null,
  mood: null,
  platform: "",
  includeShelf: false,
};

const builtin = (name: string, config: Partial<PresetConfig>): Preset => ({
  name,
  builtin: true,
  config: { ...DEFAULT_CONFIG, ...config },
});

/**
 * The plan suggested a Steam Deck preset too; the owner has no Deck, and with
 * no compatibility data it would only be Weeknight under another name.
 * Budgets are stops the page's sliders can show, so applying one lands exactly.
 */
export const BUILTIN_PRESETS: Preset[] = [
  // An hour after work: something that suits a short sitting.
  builtin("Weeknight", { timeMode: "play-for", budget: 1 }),
  // An afternoon: long enough that a story game isn't penalised for the sitting.
  builtin("Weekend", { timeMode: "play-for", budget: 4 }),
  builtin("With friends", { timeMode: "play-for", budget: 2, mood: "friends" }),
  // Finish what's under way: Tonight ranks by what's left, and 10h is a few
  // evenings — enough to close out most games already well along.
  builtin("Clear my backlog", { mode: "tonight", timeMode: "finish-within", budget: 10 }),
  // The Wii is on for the evening: every Wii and GameCube disc, at your place
  // or on the friend's shelf. Borrowed discs win ties (score.ts), and each
  // reason says whether the disc still needs collecting. It needs a budget
  // like the others: the page always sends one, so a preset without one
  // would never show as the one that's on.
  builtin("Console night", {
    platform: "console",
    includeShelf: true,
    timeMode: "play-for",
    budget: 2,
  }),
];

/** Long enough for "Weeknight, short and sweet"; short enough to fit a chip on a phone. */
export const PRESET_NAME_MAX = 40;

/** Same ranges as the controls and the recommend route's bounds. */
const BUDGET_MAX = 1000;
const WEIGHT_MAX = 2;
const FILTER_MAX = 200;

const HIDDEN_KEY = "presets:hidden_builtins";

export class PresetError extends Error {
  constructor(
    message: string,
    readonly status: 400 | 404 | 409 = 400,
  ) {
    super(message);
  }
}

function fail(message: string): never {
  throw new PresetError(message);
}

/**
 * Check a config from a request or a backup. Missing fields take the defaults,
 * so a preset saved by an older build still loads; anything present has to be
 * valid. Unlike the recommend route's query string this refuses rather than
 * clamps: a slider that overshoots should still show games, but a stored
 * preset that silently became something else would be a worse surprise.
 */
export function parsePresetConfig(raw: unknown): PresetConfig {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) fail("config must be an object");
  const body = raw as Record<string, unknown>;
  const unknown = Object.keys(body).filter((k) => !(k in DEFAULT_CONFIG));
  if (unknown.length) fail(`a preset doesn't have ${unknown.join(", ")}`);
  const pick = <K extends keyof PresetConfig>(key: K): unknown =>
    body[key] === undefined ? DEFAULT_CONFIG[key] : body[key];

  const mode = pick("mode") as RecommendMode;
  if (!RECOMMEND_MODES.includes(mode)) fail(`mode must be one of: ${RECOMMEND_MODES.join(", ")}`);
  const timeMode = pick("timeMode") as TimeMode;
  if (!TIME_MODES.includes(timeMode)) fail(`timeMode must be one of: ${TIME_MODES.join(", ")}`);
  const budget = pick("budget");
  if (
    budget !== null &&
    (typeof budget !== "number" || !Number.isFinite(budget) || budget < 0 || budget > BUDGET_MAX)
  ) {
    fail(`budget must be a number of hours from 0 to ${BUDGET_MAX}, or null`);
  }

  const rawWeights = pick("weights");
  if (!rawWeights || typeof rawWeights !== "object" || Array.isArray(rawWeights)) {
    fail("weights must be an object");
  }
  const w = rawWeights as Record<string, unknown>;
  const extra = Object.keys(w).filter((k) => !(k in DEFAULT_WEIGHTS));
  if (extra.length) fail(`there's no weight called ${extra.join(", ")}`);
  const weights = { ...DEFAULT_WEIGHTS };
  for (const k of Object.keys(DEFAULT_WEIGHTS) as (keyof Weights)[]) {
    if (w[k] === undefined) continue;
    const v = w[k];
    if (typeof v !== "number" || !Number.isFinite(v) || v < 0 || v > WEIGHT_MAX) {
      fail(`weight ${k} must be from 0 to ${WEIGHT_MAX}`);
    }
    weights[k] = v;
  }

  const text = (key: "genre" | "tag") => {
    const v = pick(key);
    if (typeof v !== "string" || v.length > FILTER_MAX) fail(`${key} must be a short string`);
    return v;
  };
  const maxDifficulty = pick("maxDifficulty");
  if (
    maxDifficulty !== null &&
    (typeof maxDifficulty !== "number" ||
      !Number.isInteger(maxDifficulty) ||
      maxDifficulty < 1 ||
      maxDifficulty > 5)
  ) {
    fail("maxDifficulty must be 1–5, or null");
  }
  const mood = pick("mood") as Mood | null;
  if (mood !== null && !MOODS.includes(mood)) fail(`mood must be one of: ${MOODS.join(", ")}`);
  const platform = pick("platform") as PlatformFilter | "";
  if (platform !== "" && !PLATFORM_FILTERS.includes(platform)) {
    fail(`platform must be one of: ${PLATFORM_FILTERS.join(", ")}, or empty`);
  }
  const includeShelf = pick("includeShelf");
  if (typeof includeShelf !== "boolean") fail("includeShelf must be true or false");

  return {
    mode,
    timeMode,
    budget: budget as number | null,
    weights,
    genre: text("genre"),
    tag: text("tag"),
    maxDifficulty: maxDifficulty as number | null,
    mood,
    platform,
    includeShelf: includeShelf as boolean,
  };
}

export function parsePresetName(raw: unknown): string {
  if (typeof raw !== "string") fail("a preset needs a name");
  const name = raw.trim().replace(/\s+/g, " ");
  if (!name) fail("a preset needs a name");
  // Dot segments disappear from DELETE URLs and SQLite truncates names at NUL.
  if (name === "." || name === ".." || name.includes("\0")) fail("choose another preset name");
  if (name.length > PRESET_NAME_MAX) fail(`keep the name to ${PRESET_NAME_MAX} characters`);
  return name;
}

function builtinNamed(name: string): Preset | undefined {
  return BUILTIN_PRESETS.find((p) => p.name.toLowerCase() === name.toLowerCase());
}

function hiddenBuiltins(): string[] {
  const row = getDb().prepare("SELECT value FROM sync_meta WHERE key = ?").get(HIDDEN_KEY) as
    { value: string } | undefined;
  try {
    const parsed: unknown = row ? JSON.parse(row.value) : [];
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
}

function setHiddenBuiltins(names: string[]) {
  const db = getDb();
  if (names.length) {
    db.prepare(
      "INSERT INTO sync_meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
    ).run(HIDDEN_KEY, JSON.stringify(names));
  } else {
    db.prepare("DELETE FROM sync_meta WHERE key = ?").run(HIDDEN_KEY);
  }
}

/**
 * The name a preset of yours gets when a built-in takes its name: "Console
 * night (custom)", then "(custom 2)" and on, the first that `taken` doesn't
 * hold. Deterministic, so an older backup's "Console night" lands on the same
 * renamed preset as the one already in your library.
 */
export function unshadowedName(name: string, taken: (candidate: string) => boolean): string {
  const b = builtinNamed(name);
  if (!b) return name;
  for (let n = 1; ; n++) {
    const candidate = `${b.name} (${n === 1 ? "custom" : `custom ${n}`})`;
    if (!taken(candidate)) return candidate;
  }
}

/**
 * A new release can ship a built-in named like a preset you already saved
 * (8c added "Console night"). Left alone, yours would be undeletable (delete
 * hides the built-in instead) and your own backup unrestorable, so it is
 * renamed before presets are next read or written.
 */
function renameShadowedPresets(): void {
  const db = getDb();
  const rows = db.prepare("SELECT id, name FROM presets").all() as { id: number; name: string }[];
  const taken = (n: string) =>
    !!db.prepare("SELECT 1 FROM presets WHERE name = ? COLLATE NOCASE").get(n);
  for (const r of rows) {
    if (builtinNamed(r.name)) {
      db.prepare("UPDATE presets SET name = ? WHERE id = ?").run(
        unshadowedName(r.name, taken),
        r.id,
      );
    }
  }
}

/** Your own presets, oldest first, as stored. */
export function userPresets(): Preset[] {
  renameShadowedPresets();
  const rows = getDb().prepare("SELECT name, config FROM presets ORDER BY id").all() as {
    name: string;
    config: string;
  }[];
  return rows.map((r) => ({
    name: r.name,
    builtin: false,
    // Read through the parser so a preset written by an older build gets
    // today's defaults for anything it lacks.
    config: parsePresetConfig(JSON.parse(r.config)),
  }));
}

export interface PresetList {
  presets: Preset[];
  /** Built-ins you deleted, so the page can offer to bring them back. */
  hiddenBuiltins: number;
}

export function listPresets(): PresetList {
  const hidden = new Set(hiddenBuiltins());
  return {
    presets: [...BUILTIN_PRESETS.filter((p) => !hidden.has(p.name)), ...userPresets()],
    hiddenBuiltins: hidden.size,
  };
}

/**
 * Save a preset. A name already taken (case-insensitively) is refused unless
 * `replace` is set, and then keeps its original spelling and its place in the
 * list. Built-in names are refused either way, deleted or not: a preset named
 * "Weekend" that isn't the Weekend preset would be confusing the day the
 * built-in is restored.
 */
export function savePreset(
  name: string,
  config: PresetConfig,
  replace = false,
): "created" | "replaced" {
  renameShadowedPresets();
  if (builtinNamed(name)) {
    fail(`"${builtinNamed(name)!.name}" is a built-in preset — save yours under another name`);
  }
  const db = getDb();
  const existing = db.prepare("SELECT id FROM presets WHERE name = ? COLLATE NOCASE").get(name) as
    { id: number } | undefined;
  if (existing) {
    if (!replace) throw new PresetError(`there's already a preset called "${name}"`, 409);
    db.prepare("UPDATE presets SET config = ? WHERE id = ?").run(
      JSON.stringify(config),
      existing.id,
    );
    return "replaced";
  }
  db.prepare("INSERT INTO presets (name, config) VALUES (?, ?)").run(name, JSON.stringify(config));
  return "created";
}

/**
 * For a restore and its undo: set your preset `name` to `config` exactly, or
 * delete it when `config` is null. No name rules here: the backup parser has
 * already renamed any that a built-in shadows, and a restore must be able to put back
 * whatever it found.
 */
export function writePreset(name: string, config: PresetConfig | null): void {
  renameShadowedPresets();
  const db = getDb();
  if (config === null) {
    db.prepare("DELETE FROM presets WHERE name = ? COLLATE NOCASE").run(name);
    return;
  }
  const json = JSON.stringify(config);
  const updated = db
    .prepare("UPDATE presets SET config = ? WHERE name = ? COLLATE NOCASE")
    .run(json, name);
  if (!updated.changes)
    db.prepare("INSERT INTO presets (name, config) VALUES (?, ?)").run(name, json);
}

/** Your own presets go for good; a built-in is hidden until `restoreBuiltins`. */
export function deletePreset(name: string): void {
  renameShadowedPresets();
  const b = builtinNamed(name);
  if (b) {
    const hidden = hiddenBuiltins();
    if (!hidden.includes(b.name)) setHiddenBuiltins([...hidden, b.name]);
    return;
  }
  const result = getDb().prepare("DELETE FROM presets WHERE name = ? COLLATE NOCASE").run(name);
  if (!result.changes) throw new PresetError(`there's no preset called "${name}"`, 404);
}

export function restoreBuiltins(): void {
  setHiddenBuiltins([]);
}
