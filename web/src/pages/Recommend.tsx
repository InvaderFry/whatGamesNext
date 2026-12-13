import { useEffect, useRef, useState } from "react";
import {
  api,
  difficultyLabel,
  DEFAULT_WEIGHTS,
  WEIGHT_LABELS,
  type Facets,
  type Recommendation,
  type Weights,
} from "../api";
import GameCard from "../components/GameCard";
import SkeletonGrid from "../components/SkeletonGrid";
import { toast } from "../components/Toasts";

const MODES: [string, string, string][] = [
  ["play-next", "Play next", "Weighted blend of rating, backlog status, length fit, and recency"],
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

// The time-budget slider walks these stops rather than a fixed step, so the
// short end — "I've got half an hour" — is reachable without making the long
// end a 200-position crawl. Above 2h it's the same 2h steps as before.
const BUDGET_STOPS = [0.5, 1, ...Array.from({ length: 50 }, (_, i) => (i + 1) * 2)];
const DEFAULT_BUDGET_INDEX = BUDGET_STOPS.indexOf(20);

function formatBudget(hours: number): string {
  return hours < 1 ? `${hours * 60}m` : `${hours}h`;
}

export default function Recommend() {
  const [mode, setMode] = useState("play-next");
  const [budgetIndex, setBudgetIndex] = useState(DEFAULT_BUDGET_INDEX);
  const budget = BUDGET_STOPS[budgetIndex];
  const [useBudget, setUseBudget] = useState(true);
  const [results, setResults] = useState<Recommendation[] | null>(null);
  const [total, setTotal] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [roll, setRoll] = useState(0);
  const [weightsFallback, setWeightsFallback] = useState(false);
  // Set by the Reroll button only, so a reroll can ask the server to skip the
  // game on screen. A card edit also refetches, and shouldn't force a new pick.
  const rerollFrom = useRef<number | null>(null);

  const [showTuning, setShowTuning] = useState(false);
  const [weights, setWeights] = useState<Weights>(DEFAULT_WEIGHTS);
  const [genre, setGenre] = useState("");
  const [tag, setTag] = useState("");
  const [maxDifficulty, setMaxDifficulty] = useState("");
  const [facets, setFacets] = useState<Facets>({ genres: [], tags: [] });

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
  }, []);

  useEffect(() => {
    let stale = false;
    const params = new URLSearchParams({ mode });
    if (useBudget && BUDGET_MODES.includes(mode)) params.set("budget", String(budget));
    if (mode === "surprise" && rerollFrom.current != null) {
      params.set("exclude", String(rerollFrom.current));
    }
    rerollFrom.current = null;
    if (genre) params.set("genre", genre);
    if (tag) params.set("tag", tag);
    if (maxDifficulty) params.set("maxDifficulty", maxDifficulty);
    for (const [key] of WEIGHT_LABELS) params.set(`w_${key}`, String(weights[key]));
    api
      .recommend(params)
      .then((res) => {
        if (stale) return;
        setResults(res.results);
        setTotal(res.total);
        setWeightsFallback(!!res.weightsFallback);
        setError(null);
      })
      .catch((err) => {
        if (!stale) setError(err instanceof Error ? err.message : String(err));
      });
    return () => {
      stale = true;
    };
  }, [mode, budget, useBudget, roll, weights, genre, tag, maxDifficulty]);

  const modeInfo = MODES.find(([k]) => k === mode);
  const showWeights = WEIGHTED_MODES.includes(mode);
  const showBudget = BUDGET_MODES.includes(mode);
  const weightsChanged = WEIGHT_LABELS.some(([k]) => weights[k] !== DEFAULT_WEIGHTS[k]);
  const filtered = !!(genre || tag || maxDifficulty);

  return (
    <>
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

      <div className="slider-row">
        {showBudget && (
          <>
            <label>
              <input
                type="checkbox"
                checked={useBudget}
                onChange={(e) => setUseBudget(e.target.checked)}
              />{" "}
              I have about
            </label>
            <input
              type="range"
              min={0}
              max={BUDGET_STOPS.length - 1}
              step={1}
              aria-label="Time budget"
              aria-valuetext={formatBudget(budget)}
              value={budgetIndex}
              disabled={!useBudget}
              onChange={(e) => setBudgetIndex(Number(e.target.value))}
            />
            <b style={{ color: "var(--text)" }}>{formatBudget(budget)}</b> to spend on my next game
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
          {filtered ? (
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
            />
          ))}
        </div>
      )}
    </>
  );
}
