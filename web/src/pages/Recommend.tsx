import { useEffect, useRef, useState } from "react";
import {
  api,
  ApiError,
  difficultyLabel,
  DEFAULT_WEIGHTS,
  FRIENDS_WAYS,
  isFriendsMood,
  MOOD_LABELS,
  PLATFORM_FILTERS,
  WEIGHT_LABELS,
  type Facets,
  type Mood,
  type Preset,
  type PresetConfig,
  type PlatformFilter,
  type PresetList,
  type Recommendation,
  type TimeMode,
  type Weights,
} from "../api";
import GameCard from "../components/GameCard";
import SkeletonGrid from "../components/SkeletonGrid";
import { toast } from "../components/Toasts";

const MODES: [string, string, string][] = [
  ["play-next", "Play next", "Weighted blend of rating, backlog status, time fit, and recency"],
  [
    "tonight",
    "Tonight",
    "Games you're already partway through, ranked by how much is left rather than how good they are",
  ],
  ["quick-wins", "Quick wins", "Short, highly rated games you haven't touched"],
  ["backlog-shame", "Backlog shame", "Acclaimed games (80+) you've barely played"],
  ["hidden-gems", "Hidden gems", "Loved on Steam but with few reviews"],
  ["classics-missed", "Classics you missed", "8+ year old greats still unplayed"],
  ["surprise", "Surprise me", "One weighted-random pick from your best candidates"],
];

// Only these two modes use the composite score. The rest have their own fixed
// ranking in server/src/lib/score.ts and ignore the weights, so showing sliders
// for them would imply control that doesn't exist.
const WEIGHTED_MODES = ["play-next", "surprise"];

// Modes whose ranking reads the time budget: the composite's length fit (Play
// next, Surprise me), time left (Tonight) and the length cap (Quick wins). The
// others rank on rating and reviews alone, so a slider there would do nothing.
const BUDGET_MODES = ["play-next", "tonight", "quick-wins", "surprise"];

// The three ways to read a time budget; see server/src/lib/time.ts.
const TIME_MODES: [TimeMode, string][] = [
  ["play-for", "Play for"],
  ["finish-within", "Finish within"],
  ["start-new", "Start something new"],
];

// Tonight and Quick wins are short stretches by definition, so "commit to
// something long" means nothing there. The server reads it as Finish within;
// the toggle shows that rather than a choice that isn't being honoured.
const SHORT_MODES = ["tonight", "quick-wins"];

// The Finish within slider walks these stops rather than a fixed step, so the
// short end — "I've got half an hour" — is reachable without making the long
// end a 200-position crawl. Above 2h it's the same 2h steps as before.
const BUDGET_STOPS = [0.5, 1, ...Array.from({ length: 50 }, (_, i) => (i + 1) * 2)];
// The recap's tonight's pick ranks with this budget too (server lib/recap.ts),
// so it's the first card here; change both together.
const DEFAULT_BUDGET_INDEX = BUDGET_STOPS.indexOf(20);

// Play for is one sitting. Past 8h nobody is asking "what fits right now", and
// past 2h the server stops counting session length against story games anyway.
const SESSION_STOPS = [0.5, 1, 1.5, 2, 3, 4, 6, 8];
const DEFAULT_SESSION_INDEX = SESSION_STOPS.indexOf(1);

function formatBudget(hours: number): string {
  return hours < 1 ? `${hours * 60}m` : `${hours}h`;
}

/** The stop closest to `hours`, so a preset's budget lands on a slider position. */
function nearestStop(stops: number[], hours: number): number {
  let best = 0;
  stops.forEach((s, i) => {
    if (Math.abs(s - hours) < Math.abs(stops[best] - hours)) best = i;
  });
  return best;
}

/** Field by field, so it doesn't matter what order the server lists the keys in. */
function sameConfig(a: PresetConfig, b: PresetConfig): boolean {
  const { weights: wa, ...ra } = a;
  const { weights: wb, ...rb } = b;
  return (
    (Object.keys(ra) as (keyof typeof ra)[]).every((k) => ra[k] === rb[k]) &&
    WEIGHT_LABELS.every(([k]) => wa[k] === wb[k])
  );
}

export default function Recommend() {
  const [mode, setMode] = useState("play-next");
  const [timeChoice, setTimeChoice] = useState<TimeMode>("finish-within");
  const timeMode: TimeMode =
    timeChoice === "start-new" && SHORT_MODES.includes(mode) ? "finish-within" : timeChoice;
  // Each mode keeps its own position: a 1h session and a 20h finish are
  // different questions, and switching shouldn't carry one into the other.
  const [budgetIndex, setBudgetIndex] = useState(DEFAULT_BUDGET_INDEX);
  const [sessionIndex, setSessionIndex] = useState(DEFAULT_SESSION_INDEX);
  const stops = timeMode === "play-for" ? SESSION_STOPS : BUDGET_STOPS;
  const stopIndex = timeMode === "play-for" ? sessionIndex : budgetIndex;
  const setStopIndex = timeMode === "play-for" ? setSessionIndex : setBudgetIndex;
  const budget = stops[stopIndex];
  const useBudget = timeMode !== "start-new";
  const [results, setResults] = useState<Recommendation[] | null>(null);
  const [total, setTotal] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [roll, setRoll] = useState(0);
  const [weightsFallback, setWeightsFallback] = useState(false);
  const [setAside, setSetAside] = useState(0);
  // Set by the Reroll button only, so a reroll can ask the server to skip the
  // game on screen. A card edit also refetches, and shouldn't force a new pick.
  const rerollFrom = useRef<number | null>(null);

  const [showTuning, setShowTuning] = useState(false);
  const [weights, setWeights] = useState<Weights>(DEFAULT_WEIGHTS);
  const [genre, setGenre] = useState("");
  const [tag, setTag] = useState("");
  const [maxDifficulty, setMaxDifficulty] = useState("");
  const [facets, setFacets] = useState<Facets>({ genres: [], tags: [] });
  const [mood, setMood] = useState<Mood | null>(null);
  const [platform, setPlatform] = useState<PlatformFilter>("");
  const [includeShelf, setIncludeShelf] = useState(false);
  // How many games are on the borrowed shelf, borrowed or not. The platform
  // and shelf controls only appear once there's a shelf to use them on.
  const [shelfSize, setShelfSize] = useState(0);

  const [presetList, setPresetList] = useState<PresetList | null>(null);
  // The save form: null when closed. `taken` is set when the name clashed, and
  // turns the next save into a replace once you say so.
  const [saving, setSaving] = useState<{ name: string; taken: boolean } | null>(null);

  const chipRefs = useRef<(HTMLButtonElement | null)[]>([]);

  // Bumping `roll` forces a re-fetch (surprise rerolls, card edits).
  const reload = () => setRoll((r) => r + 1);

  function onChipKeyDown(e: React.KeyboardEvent, index: number) {
    const step = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
    let next = index;
    if (step !== 0) next = (index + step + MODES.length) % MODES.length;
    else if (e.key === "Home") next = 0;
    else if (e.key === "End") next = MODES.length - 1;
    else return;

    e.preventDefault();
    setMode(MODES[next][0]);
    chipRefs.current[next]?.focus();
  }

  useEffect(() => {
    api
      .facets()
      .then(setFacets)
      .catch(() => toast("Couldn't load genre/tag filters — is the server running?"));
    api
      .presets()
      .then(setPresetList)
      .catch(() => toast("Couldn't load your presets — is the server running?"));
    api
      .shelf()
      .then((s) => setShelfSize(s.borrowable + s.borrowed))
      // Not worth a toast: without it the page just hides the shelf controls.
      .catch(() => {});
  }, []);

  // What's on screen, in a preset's shape. Weights and the budget are saved
  // whatever the mode, so switching mode after applying a preset and back
  // again still finds it.
  const current: PresetConfig = {
    mode,
    timeMode,
    budget: useBudget ? budget : null,
    weights,
    genre,
    tag,
    maxDifficulty: maxDifficulty ? Number(maxDifficulty) : null,
    mood,
    platform,
    includeShelf,
  };
  const [selectedName, setSelectedName] = useState<string | null>(null);
  const matches = presetList?.presets.filter((p) => sameConfig(p.config, current));
  const activePreset = matches?.find((p) => p.name === selectedName) ?? matches?.[0] ?? null;

  function applyPreset(p: Preset) {
    setSelectedName(p.name);
    const c = p.config;
    setMode(c.mode);
    setTimeChoice(c.timeMode);
    if (c.budget != null) {
      if (c.timeMode === "play-for") setSessionIndex(nearestStop(SESSION_STOPS, c.budget));
      else setBudgetIndex(nearestStop(BUDGET_STOPS, c.budget));
    }
    setWeights(c.weights);
    setGenre(c.genre);
    setTag(c.tag);
    setMaxDifficulty(c.maxDifficulty == null ? "" : String(c.maxDifficulty));
    setMood(c.mood);
    setPlatform(c.platform);
    setIncludeShelf(c.includeShelf);
  }

  async function savePreset(replace: boolean) {
    if (!saving) return;
    const name = saving.name.trim();
    if (!name) return;
    try {
      setPresetList(await api.savePreset(name, current, replace));
      setSaving(null);
    } catch (err) {
      if (err instanceof ApiError && err.status === 409) setSaving({ ...saving, taken: true });
      else toast(err instanceof Error ? err.message : String(err));
    }
  }

  async function presetAction(work: () => Promise<PresetList>) {
    try {
      setPresetList(await work());
    } catch (err) {
      toast(err instanceof Error ? err.message : String(err));
    }
  }

  useEffect(() => {
    let stale = false;
    const params = new URLSearchParams({ mode });
    if (BUDGET_MODES.includes(mode)) {
      params.set("time", timeMode);
      if (useBudget) params.set("budget", String(budget));
    }
    if (mode === "surprise" && rerollFrom.current != null) {
      params.set("exclude", String(rerollFrom.current));
    }
    rerollFrom.current = null;
    if (genre) params.set("genre", genre);
    if (tag) params.set("tag", tag);
    if (maxDifficulty) params.set("maxDifficulty", maxDifficulty);
    if (mood) params.set("mood", mood);
    if (platform) params.set("platform", platform);
    if (includeShelf) params.set("shelf", "1");
    for (const [key] of WEIGHT_LABELS) params.set(`w_${key}`, String(weights[key]));
    api
      .recommend(params)
      .then((res) => {
        if (stale) return;
        setResults(res.results);
        setTotal(res.total);
        setWeightsFallback(!!res.weightsFallback);
        setSetAside(res.setAside ?? 0);
        setError(null);
      })
      .catch((err) => {
        if (!stale) setError(err instanceof Error ? err.message : String(err));
      });
    return () => {
      stale = true;
    };
  }, [
    mode,
    timeMode,
    budget,
    useBudget,
    roll,
    weights,
    genre,
    tag,
    maxDifficulty,
    mood,
    platform,
    includeShelf,
  ]);

  const modeInfo = MODES.find(([k]) => k === mode);
  const showWeights = WEIGHTED_MODES.includes(mode);
  const showBudget = BUDGET_MODES.includes(mode);
  const weightsChanged = WEIGHT_LABELS.some(([k]) => weights[k] !== DEFAULT_WEIGHTS[k]);
  const filtered = !!(genre || tag || maxDifficulty);

  const moodLabel = MOOD_LABELS.find(([k]) => k === mood)?.[1];

  return (
    <>
      {presetList && (
        <div className="preset-bar">
          <div className="presets" role="group" aria-label="Presets">
            {presetList.presets.map((p) => (
              <button
                key={p.name}
                className={activePreset?.name === p.name ? "active" : ""}
                aria-pressed={activePreset?.name === p.name}
                onClick={() => applyPreset(p)}
              >
                {p.name}
              </button>
            ))}
          </div>
          {activePreset && (
            <button
              className="btn secondary"
              aria-label={`Delete preset ${activePreset.name}`}
              title={
                activePreset.builtin
                  ? "Built-in: Restore built-ins brings it back"
                  : "Deletes it for good"
              }
              onClick={() => void presetAction(() => api.deletePreset(activePreset.name))}
            >
              Delete preset
            </button>
          )}
          {!saving && !activePreset && (
            <button className="btn secondary" onClick={() => setSaving({ name: "", taken: false })}>
              Save as preset
            </button>
          )}
          {presetList.hiddenBuiltins > 0 && (
            <button
              className="btn secondary"
              onClick={() => void presetAction(() => api.restoreBuiltinPresets())}
            >
              Restore built-ins
            </button>
          )}
        </div>
      )}
      {saving && (
        <form
          className="preset-save row"
          onSubmit={(e) => {
            e.preventDefault();
            void savePreset(false);
          }}
        >
          <input
            type="text"
            aria-label="Preset name"
            placeholder="Name this setup"
            maxLength={40}
            autoFocus
            value={saving.name}
            onChange={(e) => setSaving({ name: e.target.value, taken: false })}
          />
          {saving.taken ? (
            <>
              <span role="status" className="preset-taken">
                There&rsquo;s already a preset called that.
              </span>
              <button type="button" className="btn" onClick={() => void savePreset(true)}>
                Replace it
              </button>
            </>
          ) : (
            <button type="submit" className="btn" disabled={!saving.name.trim()}>
              Save
            </button>
          )}
          <button type="button" className="btn secondary" onClick={() => setSaving(null)}>
            Cancel
          </button>
        </form>
      )}

      {/* A real tablist, which means owning its keyboard contract: arrows move
          between modes and only the selected chip is in the tab order. */}
      <div className="mode-chips" role="tablist" aria-label="Recommendation mode">
        {MODES.map(([key, label], i) => (
          <button
            key={key}
            id={`mode-${key}`}
            role="tab"
            aria-selected={mode === key}
            aria-controls="mode-panel"
            tabIndex={mode === key ? 0 : -1}
            ref={(el) => {
              chipRefs.current[i] = el;
            }}
            className={mode === key ? "active" : ""}
            onClick={() => setMode(key)}
            onKeyDown={(e) => onChipKeyDown(e, i)}
          >
            {label}
          </button>
        ))}
      </div>

      {modeInfo && (
        <p className="hint" style={{ color: "var(--text-dim)", fontSize: 13 }}>
          {modeInfo[2]}
        </p>
      )}

      {/* One mood at a time, and a filter rather than a nudge: picking one
          shows only games that fit it. See server/src/lib/mood.ts. */}
      <div className="mood-chips" role="group" aria-label="Mood">
        <button
          className={mood === null ? "active" : ""}
          aria-pressed={mood === null}
          onClick={() => setMood(null)}
        >
          Any mood
        </button>
        {MOOD_LABELS.filter(([key]) => !key.startsWith("friends-")).map(([key, label]) => {
          // Play with friends stays lit while one of its narrower ways is on.
          const on = key === "friends" ? isFriendsMood(mood) : mood === key;
          return (
            <button
              key={key}
              className={on ? "active" : ""}
              aria-pressed={on}
              // Clicking it again keeps the way you picked.
              onClick={() => setMood(key === "friends" && on ? mood : key)}
            >
              {label}
            </button>
          );
        })}
      </div>
      {isFriendsMood(mood) && (
        <div className="mood-chips friends-ways" role="group" aria-label="Play with friends how">
          {FRIENDS_WAYS.map(([key, label]) => (
            <button
              key={key}
              className={mood === key ? "active" : ""}
              aria-pressed={mood === key}
              onClick={() => setMood(key)}
            >
              {label}
            </button>
          ))}
        </div>
      )}

      {/* Shown once there's a shelf. Without one every game is a PC game you
          own, and both controls would do nothing. */}
      {(shelfSize > 0 || platform || includeShelf) && (
        <div className="shelf-controls">
          <select
            aria-label="Platform"
            value={platform}
            onChange={(e) => setPlatform(e.target.value as PlatformFilter)}
          >
            {PLATFORM_FILTERS.map(([key, label]) => (
              <option key={key} value={key}>
                {label}
              </option>
            ))}
          </select>
          <label className="check">
            <input
              type="checkbox"
              checked={includeShelf}
              onChange={(e) => setIncludeShelf(e.target.checked)}
            />
            Include borrowed shelf
          </label>
        </div>
      )}

      <div className="slider-row">
        {showBudget && (
          <>
            <div className="time-modes" role="group" aria-label="Time mode">
              {TIME_MODES.map(([key, label]) => (
                <button
                  key={key}
                  className={timeMode === key ? "active" : ""}
                  aria-pressed={timeMode === key}
                  disabled={key === "start-new" && SHORT_MODES.includes(mode)}
                  title={
                    key === "start-new" && SHORT_MODES.includes(mode)
                      ? `${modeInfo?.[1]} is about short stretches`
                      : undefined
                  }
                  onClick={() => setTimeChoice(key)}
                >
                  {label}
                </button>
              ))}
            </div>
            {useBudget ? (
              <>
                <input
                  type="range"
                  min={0}
                  max={stops.length - 1}
                  step={1}
                  aria-label="Time budget"
                  aria-valuetext={formatBudget(budget)}
                  value={stopIndex}
                  onChange={(e) => setStopIndex(Number(e.target.value))}
                />
                <span>
                  <b style={{ color: "var(--text)" }}>{formatBudget(budget)}</b>{" "}
                  {timeMode === "play-for" ? "right now" : "to finish something"}
                </span>
              </>
            ) : (
              <span>Happy to commit to something long</span>
            )}
          </>
        )}
        {mode === "surprise" && (
          <button
            className="btn"
            onClick={() => {
              rerollFrom.current = results?.[0]?.game.id ?? null;
              reload();
            }}
          >
            🎲 Reroll
          </button>
        )}
        <button
          className="btn secondary"
          aria-expanded={showTuning}
          onClick={() => setShowTuning(!showTuning)}
        >
          {showTuning ? "Hide tuning" : "Tune"}
        </button>
      </div>

      {showTuning && (
        <div className="settings-card">
          <h3>Tune</h3>
          <p style={{ color: "var(--text-dim)", fontSize: 13, margin: 0 }}>
            {total.toLocaleString()} game{total === 1 ? " matches" : "s match"}{" "}
            {filtered ? "your filters" : "this mode"}.
          </p>

          <div className="row">
            <select
              aria-label="Filter by genre"
              value={genre}
              onChange={(e) => setGenre(e.target.value)}
            >
              <option value="">All genres</option>
              {facets.genres.map((g) => (
                <option key={g} value={g}>
                  {g}
                </option>
              ))}
            </select>
            <select aria-label="Filter by tag" value={tag} onChange={(e) => setTag(e.target.value)}>
              <option value="">All tags</option>
              {facets.tags.map((t) => (
                <option key={t} value={t}>
                  {t}
                </option>
              ))}
            </select>
            <select
              aria-label="Maximum difficulty"
              value={maxDifficulty}
              onChange={(e) => setMaxDifficulty(e.target.value)}
            >
              <option value="">Any difficulty</option>
              {[1, 2, 3, 4, 5].map((d) => (
                <option key={d} value={d}>
                  {difficultyLabel(d)} or easier
                </option>
              ))}
            </select>
          </div>

          {showWeights ? (
            <>
              <p style={{ color: "var(--text-dim)", fontSize: 13, margin: "14px 0 0" }}>
                What should count, and how much?
              </p>
              {WEIGHT_LABELS.map(([key, label]) => (
                <div className="slider-row" key={key} style={{ marginBottom: 8 }}>
                  <label style={{ width: 90 }} htmlFor={`w-${key}`}>
                    {label}
                  </label>
                  <input
                    id={`w-${key}`}
                    type="range"
                    min={0}
                    max={2}
                    step={0.1}
                    aria-label={`${label} weight`}
                    value={weights[key]}
                    onChange={(e) => setWeights({ ...weights, [key]: Number(e.target.value) })}
                  />
                  <b style={{ color: "var(--text)" }}>{weights[key].toFixed(1)}</b>
                </div>
              ))}
              {weightsFallback && (
                <p className="notice" role="status">
                  All weights are off, so there&rsquo;s nothing to rank on. Using the default
                  weights until you turn one back up.
                </p>
              )}
              <div className="row">
                <button
                  className="btn secondary"
                  disabled={!weightsChanged}
                  onClick={() => setWeights(DEFAULT_WEIGHTS)}
                >
                  Reset to defaults
                </button>
              </div>
            </>
          ) : (
            <p style={{ color: "var(--text-dim)", fontSize: 13, margin: "14px 0 0" }}>
              {modeInfo?.[1]} has its own fixed ranking, so the score weights don&rsquo;t apply.
              Switch to <b>Play next</b> or <b>Surprise me</b> to tune them.
            </p>
          )}
        </div>
      )}

      {error && <div className="notice error">{error}</div>}
      {results && results.length === 0 && (
        <div className="empty">
          {platform === "console" && !includeShelf ? (
            <>
              Nothing borrowed fits here right now.
              <br />
              <button className="btn secondary" onClick={() => setIncludeShelf(true)}>
                Include the borrowed shelf
              </button>
            </>
          ) : moodLabel ? (
            <>
              Nothing here fits {moodLabel} in {modeInfo?.[1]}.
              <br />
              {mood === "short" ? (
                "Look for games with a time estimate and six hours or less left."
              ) : mood === "friends-online" || mood === "friends-local" ? (
                <>
                  Only games whose tags say {mood === "friends-online" ? "online" : "one screen"}{" "}
                  fit; plain Co-op or Multiplayer doesn&rsquo;t. Try <b>Any way</b>, or correct a
                  game&rsquo;s play modes from its <b>ⓘ Sources</b>.
                </>
              ) : (
                <>
                  Try another mode or mood. Games with no genres or tags yet can&rsquo;t be matched
                  to a mood, so enriching your library in <b>Settings</b> helps too.
                </>
              )}
            </>
          ) : mode === "quick-wins" && timeMode === "finish-within" && !filtered ? (
            <>
              Nothing short and well rated can be finished in {formatBudget(budget)}.
              <br />
              Try a bigger budget, or <b>Play for</b> to find something to dip into.
            </>
          ) : filtered ? (
            <>
              Nothing matched this mode with your current filters.
              <br />
              Try widening them in <b>Tune</b>.
            </>
          ) : (
            <>
              Nothing matched this mode.
              <br />
              Sync and enrich your library in <b>Settings</b>, or try another mode.
            </>
          )}
        </div>
      )}
      {results === null && !error ? (
        <SkeletonGrid count={6} />
      ) : (
        <div className="grid" role="tabpanel" id="mode-panel" aria-labelledby={`mode-${mode}`}>
          {(results ?? []).map((r) => (
            <GameCard
              key={`${r.game.id}-${roll}`}
              game={r.game}
              reason={r.reason}
              breakdown={r.breakdown}
              onChanged={reload}
              feedback
            />
          ))}
        </div>
      )}
      {/* Said, so a game that went missing after Not tonight or Never isn't a
          mystery. A plain link: the Library reads its filters from the URL. */}
      {setAside > 0 && (
        <p className="hint set-aside-note">
          {setAside} game{setAside === 1 ? "" : "s"} set aside by Not tonight, Ask me later or
          Never. <a href="?view=library&setAside=1">See them in the Library</a>
        </p>
      )}
    </>
  );
}
