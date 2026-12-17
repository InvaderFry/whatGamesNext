/** A Continue playing group. `borrowed` is every disc at your place, whatever its status. */
export type Activity = "recent" | "ongoing" | "stalled" | "borrowed";
export type ContinuingGame = Game & { activity: Activity };

export interface Game {
  progress_pct?: number | null;
  last_played_at?: string | null;
  remaining_hours?: number | null;
  id: number;
  title: string;
  store: "steam" | "epic" | "both" | "gog" | "itch" | "other" | "shelf";
  /** Every synced store is PC; Wii and GameCube are discs on the borrowed shelf. */
  platform: Platform;
  /**
   * Only shelf games are anything but owned: `borrowable` is still at your
   * friend's, `borrowed` is at yours now.
   */
  ownership: Ownership;
  /** When a borrowed disc came home. */
  borrowed_at: string | null;
  steam_appid: number | null;
  epic_app_name: string | null;
  playtime_minutes: number;
  metacritic: number | null;
  igdb_critic_rating: number | null;
  igdb_user_rating: number | null;
  rawg_rating: number | null;
  steam_review_pct: number | null;
  steam_review_count: number | null;
  hltb_main: number | null;
  hltb_extra: number | null;
  hltb_completionist: number | null;
  difficulty: number | null;
  difficulty_override: number | null;
  effective_rating: number | null;
  effective_difficulty: number | null;
  genres: string[];
  tags: string[];
  release_date: string | null;
  cover_url: string | null;
  status: "unplayed" | "playing" | "finished" | "abandoned";
  hidden: boolean;
  enrich_status: "pending" | "done" | "failed";
  /** 1-based position on the shortlist, or null when not shortlisted. */
  queue_position: number | null;
  /** Your own 1–10 score, which outranks critic ratings where it's set. */
  personal_rating: number | null;
  notes: string | null;
  /**
   * When it was finished: a full timestamp when the status change wrote it, or
   * a plain YYYY-MM-DD when you set it by hand. Null when nobody knows.
   */
  finished_at: string | null;
  /**
   * Recommendation feedback. A snooze (Not tonight, Ask me later) keeps the
   * game out of every recommend mode until this time, and lapses by itself.
   * Never recommend does the same for good, but unlike Hide leaves the game
   * in the Library. More/Less like this feeds the taste model.
   */
  snoozed_until: string | null;
  never_recommend: boolean;
  taste_feedback: "more" | "less" | null;
  /**
   * Your corrections (session 13). The fields above already show them in
   * place of what the sources said; this says which ones are yours.
   */
  overrides: Overrides;
  /** Multiplayer and co-op modes: your correction, or what the tags and genres say. */
  play_modes: string[];
}

/** The facts you can correct, as the server names them. */
export type OverrideField =
  | "hltb_main"
  | "hltb_extra"
  | "hltb_completionist"
  | "release_date"
  | "genres"
  | "tags"
  | "play_modes";

export interface Overrides {
  hltb_main?: number;
  hltb_extra?: number;
  hltb_completionist?: number;
  release_date?: string;
  genres?: string[];
  tags?: string[];
  play_modes?: string[];
}

/** What the sources said, under any correction. */
export interface ProviderValues {
  hltb_main: number | null;
  hltb_extra: number | null;
  hltb_completionist: number | null;
  release_date: string | null;
  genres: string[];
  tags: string[];
  play_modes: string[];
}

/** The Sources panel's data: the game, the provider values under it, and who supplied them. */
export interface GameSourcesResponse {
  game: Game;
  provider: ProviderValues;
  fields: GameSources;
}

export type Platform = "pc" | "wii" | "gamecube";
export type Ownership = "owned" | "borrowable" | "borrowed";

export const PLATFORM_LABEL: Record<Platform, string> = {
  pc: "PC",
  wii: "Wii",
  gamecube: "GameCube",
};

/**
 * Platform as the filters offer it. Wii and GameCube are one choice because
 * both play on the same Wii; each game still says which it is.
 */
export type PlatformFilter = "" | "pc" | "console";
export const PLATFORM_FILTERS: [PlatformFilter, string][] = [
  ["", "Any platform"],
  ["pc", "PC"],
  ["console", "Wii + GameCube"],
];

/** The Library's Availability filter, as the server names it. */
export type Availability = "mine" | "all" | "owned" | "borrowable" | "borrowed";
export const AVAILABILITY_OPTIONS: [Availability, string][] = [
  ["mine", "My games"],
  ["all", "Everything"],
  ["owned", "Owned"],
  ["borrowed", "Borrowed"],
  ["borrowable", "On the shelf"],
];

/** Ask me later's choices, as the server names them; "tonight" is Not tonight. */
export type SnoozePeriod = "tonight" | "week" | "month" | "quarter";

export const STORE_LABEL: Record<Game["store"], string> = {
  steam: "Steam",
  epic: "Epic",
  both: "Steam + Epic",
  gog: "GOG",
  itch: "itch.io",
  other: "Other",
  shelf: "Borrowed shelf",
};

/** What pasting titles onto the shelf would do (POST /api/shelf/preview). */
export interface ShelfImportPlan {
  platform: Platform;
  add: string[];
  onShelf: string[];
  removed: string[];
  /** Owned on PC already: skipped unless kept as a console copy too. */
  ownedOnPc: { title: string; owned: string }[];
}

export interface ShelfImportResult {
  added: number;
  keptAlongsidePc: number;
  skipped: number;
}

export interface RemovedShelfGame {
  id: number;
  title: string;
  platform: Platform;
  removed_at: string;
}

export interface ShelfSummary {
  borrowable: number;
  borrowed: number;
  removed: number;
  removedGames: RemovedShelfGame[];
}

/** A disc in a Fill from IGDB preview. */
export interface ShelfFillGame {
  igdbId: number;
  platform: Platform;
  title: string;
  rating: number | null;
}

/** A shelf game a Fill from IGDB would remove, or keeps despite the cutoff. */
export interface ShelfFillRef {
  id: number;
  title: string;
  platform: Platform;
  rating: number | null;
}

/** What filling the shelf from IGDB would do (POST /api/shelf/igdb/fetch and /preview). */
export interface ShelfFillPlan {
  minRating: number;
  /** Whether unrated games are added; off, they're in `unratedLeftOut`. */
  includeUnrated: boolean;
  add: ShelfFillGame[];
  unrated: number;
  /** Of `add`, those IGDB dates worldwide only. */
  worldwideOnly: number;
  remove: ShelfFillRef[];
  keptDespiteCutoff: ShelfFillRef[];
  alreadyOnShelf: number;
  /** Owned on PC: skipped unless its `key` is sent in `keepConsole`. */
  ownedOnPc: { title: string; owned: string; igdbId: number; platform: Platform; key: string }[];
  previouslyRemoved: ShelfFillGame[];
  /** Unrated and left out: skipped unless its `key` is sent in `keepConsole`. */
  unratedLeftOut: (ShelfFillGame & { key: string })[];
  belowCutoff: number;
  needsReview: { igdbId: number; title: string; platform: Platform; reason: string }[];
  /** Catalogue entries left out, counted by reason. */
  excluded: { reason: string; count: number }[];
  fingerprint: string;
}

export interface ShelfFillResult extends ShelfSummary {
  added: number;
  removed: number;
  keptAlongsidePc: number;
  keptUnrated: number;
}

export interface ScoreBreakdown {
  rating: number;
  unplayed: number;
  lengthFit: number;
  recency: number;
  taste: number;
}

export type Weights = ScoreBreakdown;

/** Mirrors DEFAULT_WEIGHTS in server/src/lib/score.ts, which is the source of truth. */
export const DEFAULT_WEIGHTS: Weights = {
  rating: 1,
  unplayed: 0.8,
  lengthFit: 0.6,
  recency: 0.3,
  taste: 0.7,
};

export const WEIGHT_LABELS: [keyof Weights, string][] = [
  ["rating", "Rating"],
  ["unplayed", "Untouched"],
  ["lengthFit", "Time fit"],
  ["recency", "Recency"],
  ["taste", "Your taste"],
];

export interface Recommendation {
  score: number;
  reason: string;
  breakdown: ScoreBreakdown | null;
  game: Game;
}

/** A Play together candidate: only the fields its lists show and match on. */
export interface TogetherCandidate {
  score: number;
  reason: string;
  game: Pick<
    Game,
    "id" | "title" | "store" | "steam_appid" | "epic_app_name" | "ownership" | "play_modes"
  > & {
    /** You corrected its play modes, so a friend's labels don't add to them. */
    play_modes_corrected: boolean;
  };
}

/** A game folded into an entry you already had, matched on its title. */
export interface MergeNote {
  title: string;
  into: string;
  store: Game["store"];
}

export interface SyncResult {
  source: string;
  fetched: number;
  added: number;
  updated: number;
  /** Games moved from 'unplayed' to 'playing' because they have real hours on them. */
  promoted: number;
  /** Cross-store merges, reported so a wrong one is visible instead of silent. */
  merged: MergeNote[];
}

export interface SyncStatus {
  library: {
    total: number;
    steam: number;
    epic: number;
    other: number;
    /** Games on the borrowed shelf, borrowed or not. */
    shelf: number;
    enriched: number;
    enrich_failed: number;
    enrich_pending: number;
    /** Games a lengths-only retry would ask HowLongToBeat about. */
    missing_length: number;
  };
  /** Activity history (session 11): when recording started, and how many entries so far. */
  activity?: { since: string | null; entries: number };
  enrichment: {
    running: boolean;
    /** "lengths" is a HowLongToBeat-only retry; "full" asks every source. */
    kind: "full" | "lengths";
    /** A stop was asked for; the games in flight are finishing. */
    cancelling: boolean;
    lengthsFound: number;
    total: number;
    done: number;
    failed: number;
    current: string | null;
    lastError: string | null;
    hltbUnavailable: boolean;
    /** Why HLTB lookups are failing, when they are. */
    hltbError: string | null;
    igdbUnavailable: boolean;
    rawgUnavailable: boolean;
    etaSeconds: number | null;
  };
  lastRun: {
    finishedAt: string;
    total: number;
    done: number;
    failed: number;
    /** Absent on runs recorded before these existed: read as a full, uncancelled run. */
    kind?: "full" | "lengths";
    cancelled?: boolean;
    lengthsFound?: number;
  } | null;
  /** Set when a previous run died mid-flight — the server restarted while enriching. */
  interrupted: { startedAt: string; total: number } | null;
  config: {
    steamConfigured: boolean;
    igdbConfigured: boolean;
    rawgConfigured: boolean;
    demo: boolean;
  };
}

export interface Facets {
  genres: string[];
  tags: string[];
}

export interface Stats {
  statusCounts: Record<"unplayed" | "playing" | "finished" | "abandoned", number>;
  finishedByYear: { year: string; n: number }[];
  untrackedFinishes: number;
  finishedThisYear: number;
  finishedLastYear: number;
  backlog: {
    games: number;
    knownHours: number;
    unknownLength: number;
    /** Known hours plus unsized games costed at the median known length. */
    estimatedHours: number | null;
    medianLength: number | null;
  };
  genres: { genre: string; games: number; hours: number }[];
  personal: {
    rated: number;
    average: number | null;
    top: { id: number; title: string; personal_rating: number }[];
  };
  taste: {
    /** Games that said anything at all — rated, finished or abandoned. */
    observations: number;
    /** Share of your verdicts that were positive, as a percentage. */
    baseline: number;
    liked: { key: string; affinity: number; evidence: number }[];
    disliked: { key: string; affinity: number; evidence: number }[];
  };
  totalPlaytimeHours: number;
  abandonmentRate: number | null;
  recentFinishes: { id: number; title: string; finished_at: string }[];
}

/** One game's hours in a History week (server lib/history.ts). */
export interface HistoryPlay {
  /** Tells games apart, including two same-titled ones a restore couldn't link. */
  key: string;
  game_id: number | null;
  title: string;
  platform: Platform;
  minutes: number;
  /** The sync before the hours were seen; null for entries older than session 16. */
  from: string | null;
  /** The last sync that saw them. */
  to: string;
}

export interface HistoryMark {
  game_id: number | null;
  title: string;
  platform: Platform;
  at: string;
  /** `sync`: a start the sync inferred from playtime. */
  source: "sync" | "manual";
}

export interface HistoryWeek {
  /** Monday, YYYY-MM-DD. */
  start: string;
  minutes: number;
  played: HistoryPlay[];
  started: HistoryMark[];
  finished: HistoryMark[];
  abandoned: HistoryMark[];
}

/** Since you were last here (server lib/recap.ts). */
export interface Recap {
  /** The visit it recaps from. */
  since: string;
  /** When it was shown; a dismissal names it. */
  shownAt: string;
  /** Minutes the syncs since the visit saw. */
  minutes: number;
  gamesPlayed: number;
  played: {
    key: string;
    game_id: number | null;
    title: string;
    platform: Platform;
    minutes: number;
    /** The sync before the hours were seen; null for entries older than session 16. */
    from: string | null;
    /** The last sync that saw them. */
    to: string;
  }[];
  /** The earliest the counted hours can have been played; may be before `since`. */
  earliest: string | null;
  finished: { id: number; title: string; platform: Platform; finished_at: string }[];
  stalled: { id: number; title: string; last_played_at: string; days: number } | null;
  pick: { id: number; title: string; reason: string } | null;
}

/** Days away before a recap shows; 0 is off. */
export type RecapGap = 0 | 3 | 7 | 14;

export interface RecapSettings {
  gapDays: RecapGap;
  lastVisit: string | null;
}

export interface HistoryPage {
  since: string | null;
  weeks: HistoryWeek[];
  more: boolean;
}

export interface YearInReview {
  year: number;
  years: number[];
  since: string | null;
  beforeRecording: boolean;
  partial: boolean;
  empty: boolean;
  hours: number;
  gamesPlayed: number;
  mostPlayed: { title: string; platform: Platform; hours: number }[];
  genres: { genre: string; hours: number }[];
  finished: number;
  longestFinished: { id: number; title: string; hours: number } | null;
  started: number;
  abandoned: number;
}

export interface SettingInfo {
  configured: boolean;
  source: "settings" | "env" | null;
  preview: string | null;
}

export type SettingsMap = Record<
  "steam_api_key" | "steam_id" | "igdb_client_id" | "igdb_client_secret" | "rawg_api_key",
  SettingInfo
>;

export interface RestoreSummary {
  restored: number;
  unchanged: number;
  /** Titles in the file with nothing in the library to attach them to. */
  notFound: string[];
  /** What the changed games looked like before, saved under data/backups; null if nothing changed. */
  recoveryFile: string | null;
  /** Undo only: games with fields changed since the restore, which it left alone. */
  conflicts: RestoreConflict[];
  presetsRestored?: number;
  /** Undo only: presets changed since the restore, which it left alone. */
  presetConflicts?: string[];
  /** Games added to (or, on undo, taken back out of) the removed-from-shelf list. */
  shelfRemoved?: number;
  /** Activity entries added (or, on undo, taken back out). */
  activity?: number;
  /** When history starts, if the restore or undo moved it. */
  activitySince?: { from: string | null; to: string } | null;
}

export interface RestoreConflict {
  title: string;
  fields: RestoreField[];
}

/** The fields a restore can write, as the server names them. */
export type RestoreField =
  | "status"
  | "status_changed_at"
  | "finished_at"
  | "personal_rating"
  | "progress_pct"
  | "notes"
  | "queue_position"
  | "hidden"
  | "difficulty_override"
  | "never_recommend"
  | "taste_feedback"
  | "ownership"
  | "borrowed_at"
  | "was_borrowed"
  | "shelf_kept"
  | "hltb_main_override"
  | "hltb_extra_override"
  | "hltb_completionist_override"
  | "release_date_override"
  | "genres_override"
  | "tags_override"
  | "play_modes_override";

/** The moods the server knows (server/src/lib/mood.ts), with what the page calls them. */
export type Mood =
  | "relaxing"
  | "story"
  | "challenging"
  | "mindless"
  | "explore"
  | "short"
  | "friends"
  | "friends-online"
  | "friends-local"
  | "different";

export const MOOD_LABELS: [Mood, string][] = [
  ["relaxing", "Relaxing"],
  ["story", "Story-driven"],
  ["challenging", "Challenging"],
  ["mindless", "Mindless"],
  ["explore", "Explore a world"],
  ["short", "Short and satisfying"],
  ["friends", "Play with friends"],
  ["friends-online", "Play with friends online"],
  ["friends-local", "Play with friends on one screen"],
  ["different", "Something completely different"],
];

/**
 * Play with friends, narrowed to how. These are moods of their own on the
 * server, so presets and the URL carry them like any other; the page shows
 * them as a second row under Play with friends rather than three chips.
 */
export const FRIENDS_WAYS: [Mood, string][] = [
  ["friends", "Any way"],
  ["friends-online", "Online"],
  ["friends-local", "On one screen"],
];
export const isFriendsMood = (mood: Mood | null) =>
  !!mood && FRIENDS_WAYS.some(([k]) => k === mood);

export type TimeMode = "play-for" | "finish-within" | "start-new";

/** Everything the Recommend page's controls hold, as a preset saves it. */
export interface PresetConfig {
  mode: string;
  timeMode: TimeMode;
  budget: number | null;
  weights: Weights;
  genre: string;
  tag: string;
  maxDifficulty: number | null;
  mood: Mood | null;
  platform: PlatformFilter;
  /** Offer borrowable games from the borrowed shelf too. */
  includeShelf: boolean;
}

export interface Preset {
  name: string;
  /** Ships with the app: can't be overwritten, and deleting one only hides it. */
  builtin: boolean;
  config: PresetConfig;
}

export interface PresetList {
  presets: Preset[];
  /** Built-ins you deleted, which Restore built-ins brings back. */
  hiddenBuiltins: number;
}

/** A preset a restore adds (`from` null), replaces, or on undo removes (`to` null). */
export interface PlannedPreset {
  name: string;
  from: PresetConfig | null;
  to: PresetConfig | null;
}

/** An entry in the removed-from-shelf list as a backup carries it. */
export interface RemovedShelfEntry {
  title: string;
  platform: Platform;
}

export interface RestorePreview {
  /** A recovery file undoes one restore, field by field, and can clear fields as well as set them. */
  kind: "whatgamesnext-backup" | "whatgamesnext-recovery";
  games: {
    id: number;
    title: string;
    changes: { field: RestoreField; from: string | number | null; to: string | number | null }[];
  }[];
  unchanged: number;
  notFound: string[];
  /** Undo only: fields changed since the restore, which it will leave alone. */
  conflicts: RestoreConflict[];
  /** Presets the file would add, replace or remove. CSV backups carry none. */
  presets?: PlannedPreset[];
  /** Undo only: presets changed since the restore, which it will leave alone. */
  presetConflicts?: string[];
  /**
   * Games the file adds to the removed-from-shelf list (a backup) or takes back
   * off it (an undo). Neither touches a game on the shelf.
   */
  shelfRemoved?: { add: RemovedShelfEntry[]; drop: RemovedShelfEntry[] };
  /** Activity entries the file adds (a backup) or takes back out (an undo). */
  activity?: { add: number; drop: number };
  /** When history starts, if the file moves it (and, for an undo, back). */
  activitySince?: { from: string | null; to: string } | null;
  /** Sent back with the apply, which is refused if the library changed since. */
  fingerprint: string;
}

export type LibraryExportFormat = "csv" | "md" | "json";

export interface LibraryExportOptions {
  unfinishedOnly: boolean;
  includeNotes: boolean;
}

/** An error the server answered with, carrying its status and body for callers that need more than the message. */
export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly body: unknown,
  ) {
    super(message);
  }
}

/** Where an enriched value came from (server/src/lib/provenance.ts). */
export type MetadataSource = "igdb" | "steam" | "rawg" | "hltb" | "demo" | "unknown";
export type MetadataField =
  | "igdb_critic"
  | "igdb_user"
  | "metacritic"
  | "steam_reviews"
  | "rawg_rating"
  | "hltb_main"
  | "hltb_extra"
  | "hltb_completionist"
  | "release_date"
  | "cover"
  | "genres"
  | "tags"
  | "play_modes";

export interface SourceEntry {
  source: MetadataSource;
  /** Null only for "unknown": stored before sources were tracked. */
  answered_at: string | null;
  /** How the source found the game: an exact id, or a guess by title. */
  matched_by: "igdb_id" | "steam_appid" | "igdb_link" | "title" | null;
  matched_name: string | null;
  /** 0–1, title matches only. */
  match_similarity: number | null;
}

export type GameSources = Record<MetadataField, { has_value: boolean; sources: SourceEntry[] }>;

export interface RefreshOutcome {
  finished: boolean;
  answered: MetadataSource[];
  failed: { source: MetadataSource; message: string }[];
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, init);
  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new ApiError(
      (body as { error?: string }).error ?? `${res.status} ${res.statusText}`,
      res.status,
      body,
    );
  }
  return body as T;
}

const friendsPath = "/api/library-export?format=json&comparison=1";
export const api = {
  friendsDownload: friendsPath + "&download=1",
  friendsLibrary: async (signal: AbortSignal) => {
    const response = await fetch(friendsPath, { signal });
    if (!response.ok) throw new Error("Couldn’t load your library.");
    return response.text();
  },
  /** The signal is how the Library drops a request whose filters are already stale. */
  games: (params: URLSearchParams, signal?: AbortSignal) =>
    request<{ count: number; games: Game[] }>(`/api/games?${params}`, { signal }),
  facets: () => request<Facets>("/api/games/facets"),
  patchGame: (
    id: number,
    patch: Partial<{
      status: string;
      hidden: boolean;
      difficulty_override: number | null;
      personal_rating: number | null;
      progress_pct: number | null;
      notes: string | null;
      finished_at: string | null;
      snooze: SnoozePeriod | null;
      never_recommend: boolean;
      taste_feedback: "more" | "less" | null;
    }>,
  ) =>
    request<Game>(`/api/games/${id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(patch),
    }),
  gameSources: (id: number) => request<GameSourcesResponse>(`/api/games/${id}/sources`),
  /** Sets a correction, or clears it with null. Answers like gameSources. */
  setOverrides: (id: number, patch: { [F in OverrideField]?: Overrides[F] | null }) =>
    request<GameSourcesResponse>(`/api/games/${id}/overrides`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(patch),
    }),
  /** Asks every source about one game again; resolves once they've answered. */
  refreshGame: (id: number) =>
    request<GameSourcesResponse & { outcome: RefreshOutcome }>(`/api/games/${id}/refresh`, {
      method: "POST",
    }),
  continuing: (signal?: AbortSignal) =>
    request<{ games: ContinuingGame[] }>("/api/continue", { signal }),
  queue: () => request<{ games: Game[] }>("/api/queue"),
  addToQueue: (id: number) => request<{ games: Game[] }>(`/api/queue/${id}`, { method: "POST" }),
  removeFromQueue: (id: number) =>
    request<{ games: Game[] }>(`/api/queue/${id}`, { method: "DELETE" }),
  moveInQueue: (id: number, direction: "up" | "down") =>
    request<{ games: Game[] }>(`/api/queue/${id}/move`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ direction }),
    }),
  recommend: (params: URLSearchParams) =>
    request<{
      mode: string;
      count: number;
      total: number;
      /** Every weight was zero, so the server ranked on the defaults instead. */
      weightsFallback?: boolean;
      /** Games the filters would offer that a snooze or Never recommend is keeping out. */
      setAside?: number;
      mood?: Mood | null;
      results: Recommendation[];
    }>(`/api/recommend?${params}`),
  /**
   * Every game you could play with a friend, ranked, with no page cap: owned
   * ones with or without multiplayer labels, shelf discs only with them.
   * Takes no parameters on purpose: nothing from a friend's file is sent.
   */
  together: (signal?: AbortSignal) =>
    request<{ total: number; results: TogetherCandidate[] }>("/api/recommend/together", {
      signal,
    }),
  presets: () => request<PresetList>("/api/presets"),
  /** Refused (409) when the name is taken, unless `replace` is set. */
  savePreset: (name: string, config: PresetConfig, replace = false) =>
    request<PresetList>("/api/presets", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name, config, replace }),
    }),
  deletePreset: (name: string) =>
    request<PresetList>(`/api/presets/${encodeURIComponent(name)}`, { method: "DELETE" }),
  restoreBuiltinPresets: () =>
    request<PresetList>("/api/presets/restore-builtins", { method: "POST" }),
  syncStatus: () => request<SyncStatus>("/api/sync/status"),
  syncSteam: () => request<SyncResult>("/api/sync/steam", { method: "POST" }),
  syncEpic: () => request<SyncResult>("/api/sync/epic", { method: "POST" }),
  syncImport: (store: string, text: string) =>
    request<SyncResult>("/api/sync/import", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ store, text }),
    }),
  syncEpicManual: (titles: string) =>
    request<SyncResult>("/api/sync/epic/manual", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ titles }),
    }),
  shelf: () => request<ShelfSummary>("/api/shelf"),
  previewShelf: (text: string, platform: Platform) =>
    request<ShelfImportPlan>("/api/shelf/preview", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text, platform }),
    }),
  importShelf: (text: string, platform: Platform, keepConsole: string[]) =>
    request<ShelfImportResult>("/api/shelf/import", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text, platform, keepConsole }),
    }),
  fetchShelfCatalogue: (minRating: number, includeUnrated: boolean) =>
    request<{ fetchId: string; fetchedAt: string; plan: ShelfFillPlan }>("/api/shelf/igdb/fetch", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ minRating, includeUnrated }),
    }),
  previewShelfFill: (fetchId: string, minRating: number, includeUnrated: boolean) =>
    request<ShelfFillPlan>("/api/shelf/igdb/preview", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ fetchId, minRating, includeUnrated }),
    }),
  applyShelfFill: (fetchId: string, plan: ShelfFillPlan, keepConsole: string[]) =>
    request<ShelfFillResult>("/api/shelf/igdb/apply", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        fetchId,
        minRating: plan.minRating,
        includeUnrated: plan.includeUnrated,
        fingerprint: plan.fingerprint,
        keepConsole,
      }),
    }),
  borrowGame: (id: number) => request<Game>(`/api/games/${id}/borrow`, { method: "POST" }),
  /** Several shelf discs came home at once (the To borrow list). */
  borrowGames: (ids: number[]) =>
    request<ShelfSummary & { newlyBorrowed: number }>("/api/shelf/borrow", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ids }),
    }),
  returnGame: (id: number) => request<Game>(`/api/games/${id}/return`, { method: "POST" }),
  removeFromShelf: (id: number) =>
    request<ShelfSummary>(`/api/shelf/games/${id}`, { method: "DELETE" }),
  restoreRemovedShelfGame: (id: number) =>
    request<ShelfSummary & { game: Game }>(`/api/shelf/removed/${id}/restore`, {
      method: "POST",
    }),
  stats: () => request<Stats>("/api/stats"),
  history: (offset = 0, signal?: AbortSignal) =>
    request<HistoryPage>(`/api/history?offset=${offset}`, { signal }),
  /** No year: the server's own, which is how it files entries (UTC). */
  yearInReview: (year: number | null, signal?: AbortSignal) =>
    request<YearInReview>(`/api/stats/year${year == null ? "" : `?year=${year}`}`, { signal }),
  /** The app opened: a recap if one is due, recorded as shown on the server. */
  openRecap: () => request<{ recap: Recap | null }>("/api/recap/open", { method: "POST" }),
  /** Names the recap by its shownAt, so an old tab can't dismiss a newer one. */
  dismissRecap: (shownAt: string) =>
    request<RecapSettings & { dismissed: boolean }>("/api/recap/dismiss", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ shownAt }),
    }),
  recapSettings: () => request<RecapSettings>("/api/recap/settings"),
  saveRecapSettings: (gapDays: RecapGap) =>
    request<RecapSettings>("/api/recap/settings", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ gapDays }),
    }),
  settings: () => request<SettingsMap>("/api/settings"),
  saveSettings: (patch: Partial<Record<keyof SettingsMap, string | null>>) =>
    request<SettingsMap>("/api/settings", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(patch),
    }),
  startEnrich: () => request<{ started: boolean }>("/api/sync/enrich", { method: "POST" }),
  retryFailedEnrich: () =>
    request<{ requeued: number }>("/api/sync/enrich/retry-failed", { method: "POST" }),
  refreshEnrich: () =>
    request<{ requeued: number }>("/api/sync/enrich/refresh", { method: "POST" }),
  retryLengths: () =>
    request<{ started: boolean; total: number }>("/api/sync/enrich/lengths", { method: "POST" }),
  cancelEnrich: () =>
    request<{ cancelling: boolean }>("/api/sync/enrich/cancel", { method: "POST" }),
  /** A plain link, so the browser saves the file rather than the app buffering it. */
  exportUrl: (format: "json" | "csv") => `/api/export?format=${format}`,
  libraryExportUrl: (format: LibraryExportFormat, opts: LibraryExportOptions, download = true) => {
    const params = new URLSearchParams({ format });
    if (opts.unfinishedOnly) params.set("unfinished", "1");
    if (opts.includeNotes) params.set("notes", "1");
    if (download) params.set("download", "1");
    return `/api/library-export?${params}`;
  },
  /** The Markdown export as text, for "Copy for AI" to put on the clipboard. */
  libraryMarkdown: async (opts: LibraryExportOptions) => {
    const res = await fetch(api.libraryExportUrl("md", opts, false));
    if (!res.ok) throw new Error(`${res.status} ${res.statusText}`);
    return res.text();
  },
  /** What a restore would change. Writes nothing. */
  previewRestore: (text: string) =>
    request<RestorePreview>("/api/import/preview", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text }),
    }),
  /**
   * With the preview's fingerprint, the server refuses (409, with the new
   * preview in the body) if the library changed since it was shown.
   */
  restoreBackup: (text: string, fingerprint?: string) =>
    request<RestoreSummary>("/api/import", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text, fingerprint }),
    }),
  undoRestore: (file: string) =>
    request<RestoreSummary>("/api/import/undo", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ file }),
    }),
};

export function formatPlaytime(minutes: number): string {
  if (minutes === 0) return "never played";
  if (minutes < 60) return `${minutes}m played`;
  return `${Math.round(minutes / 6) / 10}h played`;
}

export function difficultyLabel(d: number | null): string {
  if (d == null) return "?";
  return ["", "Relaxing", "Easy", "Moderate", "Hard", "Punishing"][d] ?? "?";
}
