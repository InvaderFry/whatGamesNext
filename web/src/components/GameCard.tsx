import { useState } from "react";
import {
  api,
  difficultyLabel,
  formatPlaytime,
  PLATFORM_LABEL,
  STORE_LABEL,
  type Activity,
  type Game,
  type ScoreBreakdown,
  type SnoozePeriod,
} from "../api";
import { toast } from "./Toasts";
import GameSources from "./GameSources";

type Patch = Parameters<typeof api.patchGame>[1];

/** Ask me later's choices. Not tonight has its own button. */
const SNOOZE_CHOICES: [SnoozePeriod, string][] = [
  ["week", "in a week"],
  ["month", "in a month"],
  ["quarter", "in 3 months"],
];

/**
 * Not tonight ends at 4am (lib/feedback.ts), always less than a day away, so
 * anything that short reads as "not tonight" rather than as tomorrow's date.
 */
const NOT_TONIGHT_MS = 24 * 3600 * 1000;

function formatDay(iso: string): string {
  const d = new Date(iso);
  const sameYear = d.getFullYear() === new Date().getFullYear();
  return d.toLocaleDateString(undefined, {
    day: "numeric",
    month: "short",
    year: sameYear ? undefined : "numeric",
  });
}

/** What an active snooze should say, or null when there is none (or it has lapsed). */
function describeSnooze(until: string | null): string | null {
  if (!until) return null;
  const left = new Date(until).getTime() - Date.now();
  if (!(left > 0)) return null;
  return left <= NOT_TONIGHT_MS ? "Not tonight" : `Snoozed until ${formatDay(until)}`;
}

const BREAKDOWN_LABELS: [keyof ScoreBreakdown, string][] = [
  ["rating", "rating"],
  ["unplayed", "untouched"],
  ["lengthFit", "time fit"],
  ["recency", "recency"],
  ["taste", "your taste"],
];

function describeBreakdown(b: ScoreBreakdown): string {
  return BREAKDOWN_LABELS.filter(([k]) => b[k] >= 0.005)
    .sort((x, y) => b[y[0]] - b[x[0]])
    .map(([k, label]) => `${label} ${Math.round(b[k] * 100)}%`)
    .join(" · ");
}

/** Today as YYYY-MM-DD in the user's own time zone, the date input's `max`. */
function localToday(): string {
  const d = new Date();
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/**
 * The same floor the server holds (routes/library.ts). It also keeps a date
 * input from saving mid-typing: entering a year passes through 0002, 0020 and
 * 0201, each a complete and valid date as far as the input is concerned.
 */
const EARLIEST_FINISH = "1970-01-01";

/** The store badge, which for a shelf game says which console and where the disc is. */
function storeBadge(game: Game): string {
  if (game.store !== "shelf") return STORE_LABEL[game.store];
  const where = game.ownership === "borrowed" ? "borrowed" : "on the shelf";
  return `${PLATFORM_LABEL[game.platform]} · ${where}`;
}

/** Whole days since `iso`, for "borrowed 5 days ago". */
function daysSince(iso: string): number {
  return Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 86_400_000));
}

const STATUS_WORD: Record<Game["status"], string> = {
  playing: "Playing",
  unplayed: "Not started",
  finished: "Finished",
  abandoned: "Abandoned",
};

/**
 * A borrowed disc's line on Continue playing: what you're doing with it, and
 * how long it's been at your place. No due dates, because the friend set none;
 * a finished or abandoned disc just says it can go back.
 */
export function borrowedLabel(game: Pick<Game, "status" | "borrowed_at">): string {
  const status = STATUS_WORD[game.status];
  if (game.status === "finished" || game.status === "abandoned") {
    return `${status} · ready to return`;
  }
  if (!game.borrowed_at) return `${status} · borrowed`;
  const days = daysSince(game.borrowed_at);
  const ago = days === 0 ? "today" : days === 1 ? "1 day ago" : `${days} days ago`;
  return `${status} · borrowed ${ago}`;
}

function ratingClass(r: number | null): string {
  if (r == null) return "";
  if (r >= 80) return "rating-good";
  if (r >= 60) return "rating-mid";
  return "rating-bad";
}

export default function GameCard({
  game: initial,
  activity,
  reason,
  breakdown,
  onChanged,
  showShortlistToggle = true,
  feedback = false,
}: {
  game: Game;
  activity?: Activity;
  reason?: string;
  breakdown?: ScoreBreakdown | null;
  onChanged?: () => void;
  /** Off on the Shortlist page, where each row already has a remove button —
   *  two controls doing the same job would carry the same label. */
  showShortlistToggle?: boolean;
  /** On the Recommend page: Not tonight, Ask me later, Never recommend,
   *  Already completed and More/Less like this. */
  feedback?: boolean;
}) {
  const [game, setGame] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [coverFailed, setCoverFailed] = useState(false);
  const [noteOpen, setNoteOpen] = useState(false);
  const [sourcesOpen, setSourcesOpen] = useState(false);
  const [noteDraft, setNoteDraft] = useState(initial.notes ?? "");

  async function toggleShortlist() {
    const listed = game.queue_position != null;
    setBusy(true);
    try {
      await (listed ? api.removeFromQueue(game.id) : api.addToQueue(game.id));
      // The card owns its copy of the game, so reflect the change locally
      // rather than making the whole page reload for one toggle.
      setGame((g) => ({ ...g, queue_position: listed ? null : Number.MAX_SAFE_INTEGER }));
      setError(null);
      onChanged?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Update failed");
    } finally {
      setBusy(false);
    }
  }

  async function patch(p: Patch): Promise<boolean> {
    setBusy(true);
    try {
      const updated = await api.patchGame(game.id, p);
      setGame(updated);
      setError(null);
      onChanged?.();
      return true;
    } catch (err) {
      setError(err instanceof Error ? err.message : "Update failed");
      return false;
    } finally {
      setBusy(false);
    }
  }

  /**
   * A change that takes the card off the Recommend page. The undo lives on a
   * toast rather than the card, because the list reloads without it, and it
   * talks to the API directly for the same reason: this card may be gone.
   */
  async function setAside(p: Patch, message: string, undo: Patch) {
    if (!(await patch(p))) return;
    const { id, title } = game;
    toast(message, {
      label: "Undo",
      onClick: () => {
        api
          .patchGame(id, undo)
          .then(() => onChanged?.())
          .catch((err: unknown) =>
            toast(`Couldn't undo for ${title}: ${err instanceof Error ? err.message : err}`),
          );
      },
    });
  }

  function snooze(period: SnoozePeriod) {
    const when = SNOOZE_CHOICES.find(([p]) => p === period)?.[1];
    const message =
      period === "tonight" ? `${game.title}: not tonight.` : `${game.title}: ask again ${when}.`;
    void setAside({ snooze: period }, message, { snooze: null });
  }

  /**
   * Borrow or return, then reload the page: either can move the card in or
   * out of what the page is showing (Continue playing, the default
   * recommendations), so a local update alone could leave it stranded.
   */
  async function shelfAction(work: () => Promise<Game>): Promise<boolean> {
    setBusy(true);
    try {
      setGame(await work());
      setError(null);
      onChanged?.();
      return true;
    } catch (err) {
      setError(err instanceof Error ? err.message : "Update failed");
      return false;
    } finally {
      setBusy(false);
    }
  }

  /** A status change, which on a borrowed disc that's now done offers to hand it back. */
  async function setStatus(status: string) {
    if (!(await patch({ status }))) return;
    if (game.ownership === "borrowed" && (status === "finished" || status === "abandoned")) {
      const { id, title } = game;
      toast(`${title} is ${status}. Return it too?`, {
        label: "Return it",
        onClick: () => {
          api
            .returnGame(id)
            .then((updated) => {
              setGame(updated);
              onChanged?.();
            })
            .catch((err: unknown) =>
              toast(`Couldn't return ${title}: ${err instanceof Error ? err.message : err}`),
            );
        },
      });
    }
  }

  async function removeFromShelf() {
    const yours =
      game.status !== "unplayed" ||
      game.notes ||
      game.personal_rating != null ||
      game.progress_pct != null;
    const ask = yours
      ? `Remove ${game.title} from the borrowed shelf? Its status, rating and notes go with it.`
      : `Remove ${game.title} from the borrowed shelf? It won't come back if you paste it again.`;
    if (!window.confirm(ask)) return;
    setBusy(true);
    try {
      await api.removeFromShelf(game.id);
      toast(`${game.title} removed from the shelf. Settings → Borrowed shelf can put it back.`);
      onChanged?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't remove it");
      setBusy(false);
    }
  }

  const snoozeLabel = describeSnooze(game.snoozed_until);

  return (
    <div className="card">
      {game.cover_url && !coverFailed ? (
        <img
          className="cover"
          src={game.cover_url}
          alt={`${game.title} cover art`}
          loading="lazy"
          onError={() => setCoverFailed(true)}
        />
      ) : (
        <div className="cover-placeholder">{game.title}</div>
      )}
      <div className="body">
        <div className="title">{game.title}</div>
        {activity === "borrowed" && (
          <div className="resume-info">
            <strong>{borrowedLabel(game)}</strong>
          </div>
        )}
        {/* A borrowed disc you're playing gets the same time left and progress
            as any game under way, under its borrowed line. */}
        {activity && (activity !== "borrowed" || game.status === "playing") && (
          <div className="resume-info">
            <strong>
              {game.remaining_hours == null
                ? "Time left unknown"
                : game.remaining_hours > 0 && game.remaining_hours < 0.1
                  ? "Under 0.1h left"
                  : `≈ ${Number(game.remaining_hours.toFixed(1))}h left`}
            </strong>
            <span>
              {initial.last_played_at
                ? `Last played ${initial.last_played_at.slice(0, 10)}`
                : activity === "recent"
                  ? "Recent on Steam · date unknown"
                  : "Last played unknown"}
            </span>
            <label>
              Progress
              <select
                aria-label={`Progress for ${game.title}`}
                disabled={busy}
                value={game.progress_pct ?? ""}
                onChange={(e) =>
                  void patch({
                    progress_pct: e.target.value === "" ? null : Number(e.target.value),
                  })
                }
              >
                <option value="">Use playtime</option>
                {Array.from({ length: 101 }, (_, pct) => pct)
                  .filter((pct) => pct % 5 === 0 || pct === game.progress_pct)
                  .map((pct) => (
                    <option key={pct} value={pct}>
                      {pct}%
                    </option>
                  ))}
              </select>
            </label>
            {game.progress_pct != null && (
              <progress
                aria-label={`Estimated progress for ${game.title}`}
                max={100}
                value={game.progress_pct}
              />
            )}
          </div>
        )}
        {reason && <div className="reason">{reason}</div>}
        {breakdown && <div className="breakdown">why: {describeBreakdown(breakdown)}</div>}
        {error && <div className="card-error">{error}</div>}
        <div className="badges">
          <span className="badge store">{storeBadge(game)}</span>
          {/* The Borrowed group's line already says how long ago. */}
          {game.ownership === "borrowed" && game.borrowed_at && activity !== "borrowed" && (
            <span className="badge" title="Borrowed on">
              {daysSince(game.borrowed_at) === 0
                ? "borrowed today"
                : `borrowed ${daysSince(game.borrowed_at)}d ago`}
            </span>
          )}
          {/* Your own score is shown as itself rather than folded into the
              critic badge, even though it's what the ranking now uses. */}
          {game.personal_rating != null && (
            <span className={`badge ${ratingClass(game.personal_rating * 10)}`} title="Your rating">
              ♥ {game.personal_rating}/10
            </span>
          )}
          {game.effective_rating != null && game.personal_rating == null && (
            <span className={`badge ${ratingClass(game.effective_rating)}`}>
              ★ {Math.round(game.effective_rating)}
            </span>
          )}
          {game.hltb_main != null && (
            <span
              className="badge"
              title={game.overrides?.hltb_main != null ? "Your correction" : undefined}
            >
              ⏱ {game.hltb_main}h main{game.overrides?.hltb_main != null && " ✎"}
            </span>
          )}
          {game.effective_difficulty != null && (
            <span className="badge">⚔ {difficultyLabel(game.effective_difficulty)}</span>
          )}
          <span className="badge">{formatPlaytime(game.playtime_minutes)}</span>
          {game.status === "finished" && game.finished_at && (
            <span className="badge" title="Finished on">
              ✓ {game.finished_at.slice(0, 10)}
            </span>
          )}
          {game.steam_review_pct != null && (
            <span className="badge">{game.steam_review_pct}% on Steam</span>
          )}
        </div>
        {game.genres.length > 0 && (
          <div className="badges">
            {game.genres.slice(0, 4).map((g) => (
              <span key={g} className="badge">
                {g}
              </span>
            ))}
          </div>
        )}

        {/* What feedback is doing to this game, wherever the card is shown,
            each with its own way back. On a recommendation card the More/Less
            buttons below already show their state. */}
        {(snoozeLabel || game.never_recommend || (game.taste_feedback && !feedback)) && (
          <div className="badges feedback-state">
            {snoozeLabel && (
              <span className="badge set-aside">
                <span>{snoozeLabel}</span>
                <button
                  className="badge-clear"
                  disabled={busy}
                  aria-label={`Stop snoozing ${game.title}`}
                  onClick={() => void patch({ snooze: null })}
                >
                  ×
                </button>
              </span>
            )}
            {game.never_recommend && (
              <span className="badge set-aside">
                <span>Never recommended</span>
                <button
                  className="badge-clear"
                  disabled={busy}
                  aria-label={`Recommend ${game.title} again`}
                  onClick={() => void patch({ never_recommend: false })}
                >
                  ×
                </button>
              </span>
            )}
            {game.taste_feedback && !feedback && (
              <span className="badge">
                <span>{game.taste_feedback === "more" ? "More like this" : "Less like this"}</span>
                <button
                  className="badge-clear"
                  disabled={busy}
                  aria-label={`Clear ${
                    game.taste_feedback === "more" ? "More" : "Less"
                  } like this for ${game.title}`}
                  onClick={() => void patch({ taste_feedback: null })}
                >
                  ×
                </button>
              </span>
            )}
          </div>
        )}

        {game.notes && !noteOpen && <div className="card-note">{game.notes}</div>}
        {noteOpen && (
          <div className="take">
            <label>
              <span>Your rating</span>
              <select
                disabled={busy}
                aria-label={`Your rating for ${game.title}`}
                value={game.personal_rating ?? ""}
                onChange={(e) =>
                  void patch({
                    personal_rating: e.target.value === "" ? null : Number(e.target.value),
                  })
                }
              >
                <option value="">—</option>
                {[10, 9, 8, 7, 6, 5, 4, 3, 2, 1].map((n) => (
                  <option key={n} value={n}>
                    {n}/10
                  </option>
                ))}
              </select>
            </label>
            {game.status === "finished" && (
              <label>
                <span>Finished on</span>
                <input
                  type="date"
                  disabled={busy}
                  aria-label={`Finish date for ${game.title}`}
                  min={EARLIEST_FINISH}
                  max={localToday()}
                  value={game.finished_at?.slice(0, 10) ?? ""}
                  onChange={(e) => {
                    const value = e.target.value;
                    if (value === "") void patch({ finished_at: null });
                    else if (value >= EARLIEST_FINISH) void patch({ finished_at: value });
                  }}
                />
              </label>
            )}
            <textarea
              rows={3}
              disabled={busy}
              aria-label={`Notes on ${game.title}`}
              placeholder="dropped at the swamp…"
              value={noteDraft}
              onChange={(e) => setNoteDraft(e.target.value)}
              // Saved on blur so a note isn't lost by clicking away, and so
              // every keystroke isn't a request.
              onBlur={() => {
                if (noteDraft.trim() !== (game.notes ?? "")) void patch({ notes: noteDraft });
              }}
            />
          </div>
        )}
        {sourcesOpen && (
          <GameSources
            game={game}
            onLoaded={setGame}
            onRefreshed={(updated) => {
              setGame(updated);
              onChanged?.();
            }}
          />
        )}
        {/* Gated on the appid rather than the store: a "both" game is launchable,
            a manually-imported or GOG one has no id to launch with. */}
        {game.steam_appid != null && (
          <div className="actions">
            <a
              href={`steam://rungameid/${game.steam_appid}`}
              aria-label={`Launch ${game.title} in Steam`}
            >
              ▶ Play
            </a>
            <a
              href={`https://store.steampowered.com/app/${game.steam_appid}/`}
              target="_blank"
              rel="noreferrer noopener"
              aria-label={`Open ${game.title} on the Steam store`}
            >
              Store ↗
            </a>
          </div>
        )}
        {game.store === "shelf" && (
          <div className="shelf-actions" role="group" aria-label={`Borrowing ${game.title}`}>
            {game.ownership === "borrowed" ? (
              <button
                disabled={busy}
                aria-label={`Return ${game.title}`}
                title="It's gone back to your friend. Status and progress are kept for next time."
                onClick={() => void shelfAction(() => api.returnGame(game.id))}
              >
                ↩ Return it
              </button>
            ) : (
              <button
                disabled={busy}
                aria-label={`Borrow ${game.title}`}
                title="The disc is at your place now. It doesn't change the play status."
                onClick={() => void shelfAction(() => api.borrowGame(game.id))}
              >
                📀 Borrow it
              </button>
            )}
            <button
              disabled={busy}
              aria-label={`Remove ${game.title} from the borrowed shelf`}
              title="Take it off the shelf for good: your friend doesn't have this one"
              onClick={() => void removeFromShelf()}
            >
              Friend doesn&rsquo;t have it
            </button>
          </div>
        )}
        {feedback && (
          <div className="feedback" role="group" aria-label={`Feedback on ${game.title}`}>
            <button
              disabled={busy}
              aria-label={`Not tonight for ${game.title}`}
              title="Leave it out until tomorrow"
              onClick={() => snooze("tonight")}
            >
              Not tonight
            </button>
            {/* A select rather than a menu: three choices, and the platform's
                own picker is keyboard- and touch-friendly for free. */}
            <select
              disabled={busy}
              aria-label={`Ask me later about ${game.title}`}
              value=""
              onChange={(e) => {
                if (e.target.value) snooze(e.target.value as SnoozePeriod);
              }}
            >
              <option value="">Ask me later…</option>
              {SNOOZE_CHOICES.map(([period, label]) => (
                <option key={period} value={period}>
                  {label}
                </option>
              ))}
            </select>
            <button
              disabled={busy}
              aria-label={`Never recommend ${game.title}`}
              title="Never recommend it, but keep it in the Library (Hide removes it from there too)"
              onClick={() =>
                void setAside(
                  { never_recommend: true },
                  `${game.title} won't be recommended again.`,
                  { never_recommend: false },
                )
              }
            >
              Never
            </button>
            {game.status !== "finished" && (
              <button
                disabled={busy}
                aria-label={`Already completed ${game.title}`}
                title="Mark it finished"
                onClick={() =>
                  void setAside(
                    { status: "finished" },
                    game.ownership === "borrowed"
                      ? `${game.title} marked finished. Return it from the Library when it goes back.`
                      : `${game.title} marked finished.`,
                    { status: game.status },
                  )
                }
              >
                Completed
              </button>
            )}
            {(["more", "less"] as const).map((way) => (
              <button
                key={way}
                disabled={busy}
                aria-pressed={game.taste_feedback === way}
                className={game.taste_feedback === way ? "active" : ""}
                aria-label={`${way === "more" ? "More" : "Less"} like ${game.title}`}
                title={`${
                  way === "more" ? "More" : "Less"
                } like this: teaches your taste profile about its genres and tags`}
                onClick={() =>
                  void patch({ taste_feedback: game.taste_feedback === way ? null : way })
                }
              >
                {way === "more" ? "👍 More" : "👎 Less"}
              </button>
            ))}
          </div>
        )}
        <div className="controls">
          <select
            value={game.status}
            disabled={busy}
            onChange={(e) => void setStatus(e.target.value)}
            title="Play status"
            aria-label={`Play status for ${game.title}`}
          >
            <option value="unplayed">Unplayed</option>
            <option value="playing">Playing</option>
            <option value="finished">Finished</option>
            <option value="abandoned">Abandoned</option>
          </select>
          <select
            value={game.difficulty_override ?? ""}
            disabled={busy}
            onChange={(e) =>
              void patch({
                difficulty_override: e.target.value === "" ? null : Number(e.target.value),
              })
            }
            title="Difficulty override"
            aria-label={`Difficulty override for ${game.title}`}
          >
            <option value="">Auto diff.</option>
            {[1, 2, 3, 4, 5].map((d) => (
              <option key={d} value={d}>
                {difficultyLabel(d)}
              </option>
            ))}
          </select>
          {showShortlistToggle && (
            <button
              disabled={busy}
              aria-pressed={game.queue_position != null}
              aria-label={`${game.queue_position != null ? "Remove" : "Add"} ${game.title} ${
                game.queue_position != null ? "from" : "to"
              } the shortlist`}
              onClick={() => void toggleShortlist()}
            >
              {game.queue_position != null ? "★ Listed" : "☆ Shortlist"}
            </button>
          )}
          <button
            disabled={busy}
            aria-expanded={noteOpen}
            aria-label={`Your rating and notes for ${game.title}`}
            onClick={() => setNoteOpen((o) => !o)}
          >
            {game.personal_rating != null || game.notes ? "✎ Edit take" : "✎ Rate"}
          </button>
          <button
            aria-expanded={sourcesOpen}
            aria-label={`Where ${game.title}'s data comes from`}
            title="Where each rating, length and tag came from, and how old it is"
            onClick={() => setSourcesOpen((o) => !o)}
          >
            ⓘ Sources
          </button>
          <button
            disabled={busy}
            aria-label={`${game.hidden ? "Unhide" : "Hide"} ${game.title}`}
            onClick={() => void patch({ hidden: !game.hidden })}
          >
            {game.hidden ? "Unhide" : "Hide"}
          </button>
        </div>
      </div>
    </div>
  );
}
