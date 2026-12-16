import { useState } from "react";
import { api, ApiError, PLATFORM_LABEL, type ShelfFillPlan, type ShelfFillResult } from "../api";

/** IGDB's 0–100 in half stars: 1★ is 20, 5★ is 100. */
const CUTOFFS = [20, 30, 40, 50, 60, 70, 80, 90, 100];
const DEFAULT_CUTOFF = 60;
/** Titles named in a row before the rest are summed up as a count. */
const TITLES_SHOWN = 8;

export function starsLabel(minRating: number): string {
  const stars = minRating / 20;
  const whole = Math.floor(stars);
  return `${whole}${stars > whole ? "½" : ""}★`;
}

function sample(titles: string[]): string {
  const shown = titles.slice(0, TITLES_SHOWN).join(", ");
  const rest = titles.length - TITLES_SHOWN;
  return rest > 0 ? `${shown} and ${rest} more` : shown;
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** "3★" or "3★ with unrated games", for saying which settings a preview is for. */
const settingsLabel = (minRating: number, includeUnrated: boolean) =>
  `${starsLabel(minRating)}${includeUnrated ? " with unrated games" : ""}`;

/**
 * Settings → Borrowed shelf → Fill from IGDB: every retail Wii and GameCube
 * disc released in North America, above a star cutoff.
 *
 * The catalogue is fetched once and held by the server, so moving the cutoff
 * re-plans straight away. Nothing is written until Apply, and Apply refuses a
 * preview that no longer matches the shelf.
 */
export default function ShelfIgdbFill({
  configured,
  onApplied,
}: {
  /** IGDB keys are set; without them this points to pasting instead. */
  configured: boolean;
  onApplied: (result: ShelfFillResult) => void;
}) {
  const [minRating, setMinRating] = useState(DEFAULT_CUTOFF);
  // Off by default: most unrated Wii and GameCube discs are budget titles
  // nobody reviewed. The preview still lists them, so a good one IGDB never
  // rated can be ticked in.
  const [includeUnrated, setIncludeUnrated] = useState(false);
  const [fetchId, setFetchId] = useState<string | null>(null);
  const [plan, setPlan] = useState<ShelfFillPlan | null>(null);
  // Your ticks, by key. They outlive a re-preview (a new cutoff, or unrated
  // games switched on and off again), so choosing among hundreds isn't lost
  // to one change; only the ticks the current preview offers are counted
  // and sent.
  const [keep, setKeep] = useState<Set<string>>(new Set());
  const [unratedFilter, setUnratedFilter] = useState("");
  const [busy, setBusy] = useState<"fetch" | "preview" | "apply" | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  if (!configured) {
    return (
      <div className="shelf-fill">
        <h4>Fill from IGDB</h4>
        <p className="hint">
          Add your IGDB Client ID and Client Secret under API keys to fill the shelf with every
          retail Wii and GameCube disc released in North America. Until then, paste titles below.
        </p>
      </div>
    );
  }

  async function run<T>(kind: "fetch" | "preview" | "apply", work: () => Promise<T>) {
    setBusy(kind);
    setError(null);
    setMessage(null);
    try {
      return await work();
    } catch (err) {
      if (err instanceof ApiError && err.status === 409) {
        const fresh = (err.body as { plan?: ShelfFillPlan }).plan;
        if (fresh) {
          // Apply found the shelf changed: show what it would do now.
          setPlan(fresh);
        } else {
          setPlan(null);
          setFetchId(null);
        }
      }
      setError(err instanceof Error ? err.message : String(err));
      return undefined;
    } finally {
      setBusy(null);
    }
  }

  async function fetchCatalogue() {
    const r = await run("fetch", () => api.fetchShelfCatalogue(minRating, includeUnrated));
    if (!r) return;
    setFetchId(r.fetchId);
    setPlan(r.plan);
    setKeep(new Set());
  }

  async function repreview(rating: number, unrated: boolean) {
    setMinRating(rating);
    setIncludeUnrated(unrated);
    if (!fetchId) return;
    const p = await run("preview", () => api.previewShelfFill(fetchId, rating, unrated));
    if (p) setPlan(p);
  }

  async function apply() {
    if (!plan || !fetchId) return;
    const r = await run("apply", () => api.applyShelfFill(fetchId, plan, chosen));
    if (!r) return;
    const parts = [`Added ${plural(r.added, "game")} to the shelf`];
    if (r.removed) parts.push(`removed ${r.removed} that no longer qualify`);
    setMessage(`${parts.join(" and ")}.`);
    setPlan(null);
    setFetchId(null);
    onApplied(r);
  }

  const offered = new Set(
    plan ? [...plan.ownedOnPc.map((m) => m.key), ...plan.unratedLeftOut.map((g) => g.key)] : [],
  );
  const chosen = [...keep].filter((k) => offered.has(k));
  const tickedUnrated = plan ? plan.unratedLeftOut.filter((g) => keep.has(g.key)).length : 0;
  const adding = plan ? plan.add.length + chosen.length : 0;
  const filterText = unratedFilter.trim().toLowerCase();
  const unratedShown = plan
    ? plan.unratedLeftOut.filter((g) => g.title.toLowerCase().includes(filterText))
    : [];
  const toggle = (key: string, on: boolean) => {
    const next = new Set(keep);
    if (on) next.add(key);
    else next.delete(key);
    setKeep(next);
  };
  // The cutoff moved but its preview didn't arrive (an error, or still on
  // its way). Applying now would apply the old cutoff, which the select no
  // longer shows, so Apply waits for a preview that matches.
  const stale =
    plan != null && (plan.minRating !== minRating || plan.includeUnrated !== includeUnrated);
  const nothingToDo = plan != null && adding === 0 && plan.remove.length === 0;
  const withConsole = (g: { title: string; platform: keyof typeof PLATFORM_LABEL }) =>
    `${g.title} (${PLATFORM_LABEL[g.platform]})`;

  return (
    <div className="shelf-fill">
      <h4>Fill from IGDB</h4>
      <p className="hint">
        Retail Wii and GameCube discs released in North America, as IGDB lists them, including games
        IGDB dates only worldwide, which are mostly North American discs too. Unrated games are left
        out unless you include them, and listed so you can pick any good ones. IGDB's data isn't
        perfect, so a European or Japanese disc may slip in (use{" "}
        <em>Friend doesn&rsquo;t have it</em> on its card) and some may be missing: check Needs
        review, and paste anything that's missing. You see what would change before anything does.
      </p>
      <div className="row">
        <label className="shelf-cutoff">
          Minimum rating{" "}
          <select
            value={minRating}
            disabled={busy !== null}
            onChange={(e) => void repreview(Number(e.target.value), includeUnrated)}
          >
            {CUTOFFS.map((r) => (
              <option key={r} value={r}>
                {starsLabel(r)} (IGDB {r}+)
              </option>
            ))}
          </select>
        </label>
        <label className="check">
          <input
            type="checkbox"
            checked={includeUnrated}
            disabled={busy !== null}
            onChange={(e) => void repreview(minRating, e.target.checked)}
          />
          Include unrated games
        </label>
        <button
          className="btn secondary"
          disabled={busy !== null}
          onClick={() => void fetchCatalogue()}
        >
          {plan ? "Fetch again" : "Fetch from IGDB"}
        </button>
      </div>
      {busy === "fetch" && (
        <p className="hint" role="status">
          Fetching the Wii and GameCube catalogue from IGDB…
        </p>
      )}

      {plan && (
        <div className="restore-preview" role="region" aria-label="IGDB shelf preview">
          <table className="shelf-fill-summary">
            <tbody>
              <tr>
                <th scope="row">Will be added</th>
                <td>{adding}</td>
                <td>
                  {[
                    plan.unrated > 0 && `${plan.unrated} unrated`,
                    plan.worldwideOnly > 0 && `${plan.worldwideOnly} dated worldwide only`,
                  ]
                    .filter(Boolean)
                    .join(", ")}
                </td>
              </tr>
              <tr>
                <th scope="row">Will be removed</th>
                <td>{plan.remove.length}</td>
                <td>{plan.remove.length > 0 && "no longer meet the cutoff"}</td>
              </tr>
              <tr>
                <th scope="row">Kept despite the cutoff</th>
                <td>{plan.keptDespiteCutoff.length}</td>
                <td>
                  {plan.keptDespiteCutoff.length > 0 && "borrowed, pasted, or with your activity"}
                </td>
              </tr>
              <tr>
                <th scope="row">Already on the shelf</th>
                <td>{plan.alreadyOnShelf}</td>
                <td />
              </tr>
              <tr>
                <th scope="row">Owned on PC</th>
                <td>{plan.ownedOnPc.length}</td>
                <td>
                  {plan.ownedOnPc.length > 0 && "skipped unless you keep the console version"}
                </td>
              </tr>
              <tr>
                <th scope="row">Previously removed</th>
                <td>{plan.previouslyRemoved.length}</td>
                <td />
              </tr>
              {!plan.includeUnrated && (
                <tr>
                  <th scope="row">Unrated, left out</th>
                  <td>{plan.unratedLeftOut.length - tickedUnrated}</td>
                  <td>
                    {tickedUnrated > 0
                      ? `${tickedUnrated} ticked to add`
                      : plan.unratedLeftOut.length > 0 && "tick any you know are good to add them"}
                  </td>
                </tr>
              )}
              <tr>
                <th scope="row">Below the cutoff</th>
                <td>{plan.belowCutoff}</td>
                <td />
              </tr>
              <tr>
                <th scope="row">Needs review</th>
                <td>{plan.needsReview.length}</td>
                <td>{plan.needsReview.length > 0 && "IGDB can't place these; not added"}</td>
              </tr>
            </tbody>
          </table>

          {plan.add.length > 0 && (
            <p className="restore-missing">Adds {sample(plan.add.map(withConsole))}.</p>
          )}
          {plan.remove.length > 0 && (
            // Every removal is listed, not sampled: these are the only rows
            // Apply deletes.
            <details className="shelf-review" open={plan.remove.length <= TITLES_SHOWN}>
              <summary>Remove {plural(plan.remove.length, "game")}</summary>
              <p className="hint">
                Filled from IGDB, untouched by you, and now below the cutoff. To keep one, shortlist
                it, borrow it or rate it, then preview again.
              </p>
              <ul>
                {plan.remove.map((g) => (
                  <li key={g.id}>
                    {withConsole(g)} <span className="hint">— IGDB {g.rating ?? "unrated"}</span>
                  </li>
                ))}
              </ul>
            </details>
          )}
          {plan.ownedOnPc.length > 0 && (
            <ul className="shelf-fill-owned">
              {plan.ownedOnPc.map((m) => (
                <li key={m.key}>
                  <label className="check">
                    <input
                      type="checkbox"
                      checked={keep.has(m.key)}
                      onChange={(e) => toggle(m.key, e.target.checked)}
                    />
                    Keep the {PLATFORM_LABEL[m.platform]} version of {m.title}
                  </label>
                </li>
              ))}
            </ul>
          )}
          {plan.unratedLeftOut.length > 0 && (
            <details className="shelf-review">
              <summary>Unrated, left out: {plural(plan.unratedLeftOut.length, "game")}</summary>
              <p className="hint">
                IGDB has no rating for these, so most are budget titles, but a good game can be
                missing its rating. Tick any you want; they're kept as your own picks, so a refresh
                won&rsquo;t take them off.
              </p>
              <input
                type="search"
                className="shelf-fill-filter"
                aria-label="Filter unrated games by title"
                placeholder="Filter by title"
                value={unratedFilter}
                onChange={(e) => setUnratedFilter(e.target.value)}
              />
              {filterText && unratedShown.length === 0 && (
                <p className="hint">No unrated game matches that.</p>
              )}
              <ul className="shelf-fill-owned">
                {unratedShown.map((g) => (
                  <li key={g.key}>
                    <label className="check">
                      <input
                        type="checkbox"
                        checked={keep.has(g.key)}
                        onChange={(e) => toggle(g.key, e.target.checked)}
                      />
                      Add {withConsole(g)}
                    </label>
                  </li>
                ))}
              </ul>
            </details>
          )}
          {plan.needsReview.length > 0 && (
            <details className="shelf-review">
              <summary>Review {plural(plan.needsReview.length, "game")}</summary>
              <p className="hint">
                Not added. If you know a disc is on the shelf, paste its title below.
              </p>
              <ul>
                {plan.needsReview.map((g) => (
                  <li key={`${g.platform}:${g.igdbId}`}>
                    {withConsole(g)} <span className="hint">— {g.reason}</span>
                  </li>
                ))}
              </ul>
            </details>
          )}

          {plan.excluded.length > 0 && (
            <details className="shelf-review">
              <summary>
                Left out{" "}
                {plural(
                  plan.excluded.reduce((n, e) => n + e.count, 0),
                  "entry",
                  "entries",
                )}
              </summary>
              <ul>
                {plan.excluded.map((e) => (
                  <li key={e.reason}>
                    {e.count} <span className="hint">— {e.reason}</span>
                  </li>
                ))}
              </ul>
            </details>
          )}

          {stale && (
            <p className="notice error" role="alert">
              This preview is for {settingsLabel(plan.minRating, plan.includeUnrated)}, not{" "}
              {settingsLabel(minRating, includeUnrated)}.{" "}
              <button
                className="btn secondary"
                disabled={busy !== null}
                onClick={() => void repreview(minRating, includeUnrated)}
              >
                Preview at {settingsLabel(minRating, includeUnrated)}
              </button>
            </p>
          )}

          <div className="row">
            <button
              className="btn"
              disabled={busy !== null || nothingToDo || stale}
              onClick={() => void apply()}
            >
              {nothingToDo ? "Nothing to change" : "Apply"}
            </button>
            <button
              className="btn secondary"
              disabled={busy !== null}
              onClick={() => {
                setPlan(null);
                setFetchId(null);
              }}
            >
              Cancel
            </button>
          </div>
        </div>
      )}

      {message && (
        <p className="hint" role="status">
          {message}
        </p>
      )}
      {error && <div className="notice error">{error}</div>}
    </div>
  );
}
