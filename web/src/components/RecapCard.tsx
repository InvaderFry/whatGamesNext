import { PLATFORM_LABEL, type Recap } from "../api";
import { duration, periodLabel, shortDate } from "../historyFormat";

type Target = "history" | "continue" | "recommend";

/** "4 months", "3 weeks": how long a stalled game has sat, roughly. */
export function idleFor(days: number): string {
  if (days >= 60) return `${Math.round(days / 30)} months`;
  if (days >= 14) return `${Math.round(days / 7)} weeks`;
  return `${days} day${days === 1 ? "" : "s"}`;
}

const onConsole = (platform: Recap["played"][number]["platform"]) =>
  platform === "pc" ? "" : ` (${PLATFORM_LABEL[platform]})`;

/**
 * Since you were last here (session 17): shown above the page when the app
 * opens after a gap. Each line says what it can and links to the page with the
 * rest; a line with nothing to say isn't there.
 */
export default function RecapCard({
  recap,
  onDismiss,
  onOpen,
}: {
  recap: Recap;
  onDismiss: () => void;
  onOpen: (page: Target) => void;
}) {
  const more = recap.gamesPlayed - recap.played.length;
  // The sync before the first one after the visit may predate it, and then
  // so may some of its hours (server lib/recap.ts).
  const early =
    recap.earliest && Date.parse(recap.earliest) < Date.parse(recap.since) ? recap.earliest : null;
  return (
    <section className="settings-card recap" aria-labelledby="recap-heading">
      <h2 id="recap-heading">Since you were last here</h2>
      <p className="hint">Since {shortDate(recap.since)}.</p>

      {recap.played.length > 0 ? (
        <div className="recap-line">
          <h3>
            Played {duration(recap.minutes)} across {recap.gamesPlayed} game
            {recap.gamesPlayed === 1 ? "" : "s"}
          </h3>
          <ul className="history-list">
            {recap.played.map((p) => (
              <li key={p.key}>
                <span className="history-title">
                  {p.title}
                  {onConsole(p.platform)}
                </span>
                <span className="history-meta">
                  {duration(p.minutes)} ·{" "}
                  {/* Several syncs' hours, some with no known start: only the end is certain. */}
                  {p.from ? periodLabel(p.from, p.to) : `seen by ${shortDate(p.to)}`}
                </span>
              </li>
            ))}
          </ul>
          {more > 0 && <p className="hint">and {more} more.</p>}
          {early && (
            <p className="hint">
              Steam reports total playtime, so hours count when a sync sees them: some of these may
              be from as early as {shortDate(early)}.
            </p>
          )}
        </div>
      ) : (
        <p className="recap-line">No playtime seen since then.</p>
      )}

      {recap.finished.length > 0 && (
        <div className="recap-line">
          <h3>Finished</h3>
          <ul className="history-list">
            {recap.finished.map((f) => (
              <li key={f.id}>
                <span className="history-title">
                  {f.title}
                  {onConsole(f.platform)}
                </span>
                <span className="history-meta">{shortDate(f.finished_at)}</span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {recap.stalled && (
        <div className="recap-line">
          <h3>Stalled</h3>
          <p>
            <span className="history-title">{recap.stalled.title}</span> hasn&rsquo;t been played
            for {idleFor(recap.stalled.days)}.{" "}
            <button className="link-button" onClick={() => onOpen("continue")}>
              Open Continue
            </button>
          </p>
        </div>
      )}

      {recap.pick && (
        <div className="recap-line">
          <h3>Tonight&rsquo;s pick</h3>
          <p>
            <span className="history-title">{recap.pick.title}</span>: {recap.pick.reason}.{" "}
            <button className="link-button" onClick={() => onOpen("recommend")}>
              More picks
            </button>
          </p>
        </div>
      )}

      <div className="row recap-actions">
        <button className="btn" onClick={onDismiss}>
          Got it
        </button>
        {recap.played.length > 0 && (
          <button className="btn secondary" onClick={() => onOpen("history")}>
            See History
          </button>
        )}
      </div>
      <p className="hint">Change how often this shows, or turn it off, in Settings.</p>
    </section>
  );
}
