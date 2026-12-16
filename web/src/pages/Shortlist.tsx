import { useCallback, useEffect, useState } from "react";
import { api, PLATFORM_LABEL, type Game } from "../api";
import GameCard from "../components/GameCard";
import SkeletonGrid from "../components/SkeletonGrid";
import { toast } from "../components/Toasts";

/**
 * The shortlisted discs still on the friend's shelf, as plain text to send
 * them: one per line with the console, in shortlist order.
 */
export function toBorrowText(games: Pick<Game, "title" | "platform">[]): string {
  return games.map((g) => `${g.title} (${PLATFORM_LABEL[g.platform]})`).join("\n");
}

/**
 * The ordered "next up" list. Reordering is buttons rather than drag-and-drop:
 * a list you can only reorder by dragging is unusable by keyboard, and this
 * needs about four entries of precision, not pixel accuracy.
 */
export default function Shortlist() {
  const [games, setGames] = useState<Game[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      setGames((await api.queue()).games);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function act(fn: () => Promise<{ games: Game[] }>) {
    setBusy(true);
    try {
      setGames((await fn()).games);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  if (games === null && !error) return <SkeletonGrid count={4} />;

  // The shortlist doubles as the list of discs to ask for (session 8c), so
  // there's no second list to keep in step with the first. Finishing a game
  // doesn't take it off the shortlist, so a finished or abandoned disc you
  // already gave back stays out of the list: you'd never ask for it again.
  const toBorrow = (games ?? []).filter(
    (g) => g.ownership === "borrowable" && g.status !== "finished" && g.status !== "abandoned",
  );

  async function copyToBorrow() {
    try {
      // Missing outside a secure context; the list is on screen to copy by hand.
      if (!navigator.clipboard) throw new Error("This browser won't allow copying here.");
      await navigator.clipboard.writeText(toBorrowText(toBorrow));
      toast(`Copied ${toBorrow.length} disc${toBorrow.length === 1 ? "" : "s"} to send.`);
    } catch (err) {
      setError(
        `${err instanceof Error ? err.message : String(err)} Select the list and copy it instead.`,
      );
    }
  }

  async function borrowAll() {
    setBusy(true);
    try {
      const r = await api.borrowGames(toBorrow.map((g) => g.id));
      toast(`Marked ${r.newlyBorrowed} disc${r.newlyBorrowed === 1 ? "" : "s"} as borrowed.`);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      {error && <div className="notice error">{error}</div>}

      {toBorrow.length > 0 && (
        <section className="to-borrow" aria-labelledby="to-borrow-heading">
          <h3 id="to-borrow-heading">
            To borrow <span>{toBorrow.length}</span>
          </h3>
          <p className="hint">Shortlisted discs that are still on your friend's shelf.</p>
          <pre className="to-borrow-list">{toBorrowText(toBorrow)}</pre>
          <div className="row">
            <button className="btn secondary" disabled={busy} onClick={() => void copyToBorrow()}>
              Copy list
            </button>
            <button className="btn" disabled={busy} onClick={() => void borrowAll()}>
              Mark all as borrowed
            </button>
          </div>
        </section>
      )}

      {games && games.length === 0 ? (
        <div className="empty">
          Your shortlist is empty.
          <br />
          Star a game from <b>What next?</b> or <b>Library</b> to queue it up here.
        </div>
      ) : (
        <>
          <p className="hint" style={{ color: "var(--text-dim)", fontSize: 13 }}>
            {games?.length} game{games?.length === 1 ? "" : "s"} queued up, in the order you plan to
            play them.
          </p>
          <ol className="queue">
            {(games ?? []).map((g, i) => (
              <li key={g.id}>
                <div className="queue-controls">
                  <span className="queue-rank" aria-hidden="true">
                    {i + 1}
                  </span>
                  <button
                    className="btn secondary"
                    disabled={busy || i === 0}
                    aria-label={`Move ${g.title} up`}
                    onClick={() => void act(() => api.moveInQueue(g.id, "up"))}
                  >
                    ↑
                  </button>
                  <button
                    className="btn secondary"
                    disabled={busy || i === (games?.length ?? 0) - 1}
                    aria-label={`Move ${g.title} down`}
                    onClick={() => void act(() => api.moveInQueue(g.id, "down"))}
                  >
                    ↓
                  </button>
                  <button
                    className="btn secondary"
                    disabled={busy}
                    aria-label={`Remove ${g.title} from the shortlist`}
                    onClick={() => void act(() => api.removeFromQueue(g.id))}
                  >
                    ✕
                  </button>
                </div>
                {/* The card keeps its own copy of the game, so "Mark all as
                    borrowed" remounts it to show the Return button. */}
                <GameCard
                  key={`${g.id}:${g.ownership}`}
                  game={g}
                  onChanged={() => void load()}
                  showShortlistToggle={false}
                />
              </li>
            ))}
          </ol>
        </>
      )}
    </>
  );
}
