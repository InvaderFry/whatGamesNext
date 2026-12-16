import { useCallback, useEffect, useState } from "react";
import { api, PLATFORM_LABEL, type ShelfImportPlan, type ShelfSummary } from "../api";
import ShelfIgdbFill from "./ShelfIgdbFill";

/** Titles named in a preview before the rest are summed up as a count. */
const PREVIEW_TITLES_SHOWN = 12;

function sample(titles: string[]): string {
  const shown = titles.slice(0, PREVIEW_TITLES_SHOWN).join(", ");
  const rest = titles.length - PREVIEW_TITLES_SHOWN;
  return rest > 0 ? `${shown} and ${rest} more` : shown;
}

/**
 * Settings → Borrowed shelf: paste the Wii and GameCube discs a friend lends
 * out, see what that would do first, and bring back games taken off the shelf.
 *
 * Pasting previews before it writes, like a restore, because a list of a few
 * hundred titles is easy to get wrong and tedious to clean up one card at a
 * time.
 */
export default function ShelfPanel({
  igdbConfigured,
  onAdded,
}: {
  /** IGDB keys are set, so the shelf can be filled from IGDB as well as pasted. */
  igdbConfigured: boolean;
  /** Games were added, so the page can offer to enrich them. */
  onAdded: (count: number) => void;
}) {
  const [summary, setSummary] = useState<ShelfSummary | null>(null);
  const [text, setText] = useState("");
  const [platform, setPlatform] = useState<"wii" | "gamecube">("wii");
  const [plan, setPlan] = useState<ShelfImportPlan | null>(null);
  // Titles owned on PC that you want on the shelf as well.
  const [keep, setKeep] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(() => {
    api
      .shelf()
      .then(setSummary)
      .catch((err: unknown) => setError(err instanceof Error ? err.message : String(err)));
  }, []);
  useEffect(load, [load]);

  async function act<T>(work: () => Promise<T>): Promise<T | undefined> {
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      return await work();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      return undefined;
    } finally {
      setBusy(false);
    }
  }

  async function preview() {
    const p = await act(() => api.previewShelf(text, platform));
    if (p) {
      setPlan(p);
      setKeep(new Set());
    }
  }

  async function apply() {
    if (!plan) return;
    const r = await act(() => api.importShelf(text, plan.platform, [...keep]));
    if (!r) return;
    setMessage(
      `Added ${r.added} game${r.added === 1 ? "" : "s"} to the shelf${
        r.skipped ? `; skipped ${r.skipped}` : ""
      }.`,
    );
    setPlan(null);
    setText("");
    load();
    if (r.added > 0) onAdded(r.added);
  }

  async function putBack(id: number, title: string) {
    const r = await act(() => api.restoreRemovedShelfGame(id));
    if (!r) return;
    setSummary(r);
    setMessage(`${title} is back on the shelf.`);
    onAdded(1);
  }

  const console_ = plan ? PLATFORM_LABEL[plan.platform] : "";

  return (
    <div className="settings-card shelf-panel">
      <h3>Borrowed shelf</h3>
      <p className="hint">
        Wii and GameCube discs a friend lends you. They stay out of your library, stats and
        recommendations until you turn on <b>Include borrowed shelf</b> on the Recommend page, or
        borrow one.
      </p>
      {summary && summary.borrowable + summary.borrowed > 0 && (
        <p className="hint">
          {summary.borrowable} on the shelf
          {summary.borrowed > 0 && ` and ${summary.borrowed} borrowed right now`}.{" "}
          <a href="?view=library&availability=borrowable">See them in the Library</a>
        </p>
      )}
      <ShelfIgdbFill
        configured={igdbConfigured}
        onApplied={(r) => {
          setSummary(r);
          if (r.added > 0) onAdded(r.added);
        }}
      />
      <h4>Paste titles</h4>
      <p className="hint">One title per line, for one console at a time.</p>
      <div className="row">
        <select
          aria-label="Console"
          value={platform}
          disabled={busy}
          onChange={(e) => {
            setPlatform(e.target.value as "wii" | "gamecube");
            setPlan(null);
          }}
        >
          <option value="wii">Wii</option>
          <option value="gamecube">GameCube</option>
        </select>
      </div>
      <div className="row">
        <textarea
          rows={5}
          aria-label="Shelf titles, one per line"
          placeholder={"Super Mario Galaxy\nMetroid Prime 3: Corruption\nZack & Wiki"}
          value={text}
          onChange={(e) => {
            setText(e.target.value);
            // A preview describes the text it was made from, not this one.
            setPlan(null);
          }}
        />
      </div>
      {!plan && (
        <div className="row">
          <button
            className="btn secondary"
            disabled={busy || !text.trim()}
            onClick={() => void preview()}
          >
            Preview
          </button>
        </div>
      )}

      {plan && (
        <div className="restore-preview" role="region" aria-label="Shelf preview">
          <p>
            {plan.add.length + keep.size === 0
              ? `Nothing new to add to the ${console_} shelf.`
              : `Adds ${plan.add.length + keep.size} ${console_} game${
                  plan.add.length + keep.size === 1 ? "" : "s"
                } to the shelf.`}
          </p>
          {plan.add.length > 0 && <p className="restore-missing">{sample(plan.add)}</p>}
          {plan.onShelf.length > 0 && (
            <p className="restore-missing">Already on the shelf: {plan.onShelf.length}.</p>
          )}
          {plan.removed.length > 0 && (
            <p className="restore-missing">
              Skipped because you removed {plan.removed.length === 1 ? "it" : "them"} before:{" "}
              {sample(plan.removed)}. Put {plan.removed.length === 1 ? "it" : "them"} back from the
              list below.
            </p>
          )}
          {plan.ownedOnPc.length > 0 && (
            <>
              <p className="restore-missing">
                You own {plan.ownedOnPc.length === 1 ? "this" : "these"} on PC already, so{" "}
                {plan.ownedOnPc.length === 1 ? "it's" : "they're"} skipped unless you want the{" "}
                {console_} version too:
              </p>
              <ul>
                {plan.ownedOnPc.map((m) => (
                  <li key={m.title}>
                    <label className="check">
                      <input
                        type="checkbox"
                        checked={keep.has(m.title)}
                        onChange={(e) => {
                          const next = new Set(keep);
                          if (e.target.checked) next.add(m.title);
                          else next.delete(m.title);
                          setKeep(next);
                        }}
                      />
                      Keep the {console_} version of {m.title}
                    </label>
                  </li>
                ))}
              </ul>
            </>
          )}
          <div className="row">
            <button
              className="btn"
              disabled={busy || plan.add.length + keep.size === 0}
              onClick={() => void apply()}
            >
              Add to shelf
            </button>
            <button className="btn secondary" disabled={busy} onClick={() => setPlan(null)}>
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

      {summary && summary.removedGames.length > 0 && (
        <details className="shelf-removed">
          <summary>Removed from the shelf ({summary.removedGames.length})</summary>
          <ul>
            {summary.removedGames.map((g) => (
              <li key={g.id}>
                <span>
                  {g.title} <span className="hint">({PLATFORM_LABEL[g.platform]})</span>
                </span>
                <button
                  className="btn secondary"
                  disabled={busy}
                  aria-label={`Put ${g.title} back on the shelf`}
                  onClick={() => void putBack(g.id, g.title)}
                >
                  Put back
                </button>
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}
