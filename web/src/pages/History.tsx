import { useEffect, useState } from "react";
import {
  api,
  PLATFORM_LABEL,
  type HistoryMark,
  type HistoryPage,
  type HistoryPlay,
  type HistoryWeek,
  type Platform,
} from "../api";
import SkeletonGrid from "../components/SkeletonGrid";
import { duration, periodLabel, shortDate } from "../historyFormat";

const consoleNote = (platform: Platform) =>
  platform === "pc" ? null : <span className="history-platform">{PLATFORM_LABEL[platform]}</span>;

function Played({ rows }: { rows: HistoryPlay[] }) {
  return (
    <ul className="history-list">
      {rows.map((p) => (
        <li key={`${p.game_id ?? p.platform}:${p.title}`}>
          <span className="history-title">{p.title}</span> {consoleNote(p.platform)}
          <span className="history-meta">
            {duration(p.minutes)} · {periodLabel(p.from, p.to)}
          </span>
        </li>
      ))}
    </ul>
  );
}

function Marks({ rows, inferred }: { rows: HistoryMark[]; inferred?: string }) {
  return (
    <ul className="history-list">
      {rows.map((m) => (
        <li key={`${m.game_id ?? m.platform}:${m.title}:${m.at}`}>
          <span className="history-title">{m.title}</span> {consoleNote(m.platform)}
          <span className="history-meta">
            {shortDate(m.at)}
            {m.source === "sync" && inferred ? ` · ${inferred}` : ""}
          </span>
        </li>
      ))}
    </ul>
  );
}

function Week({ week }: { week: HistoryWeek }) {
  const groups: [string, React.ReactNode, number][] = [
    ["Played", <Played rows={week.played} />, week.played.length],
    [
      "Started",
      <Marks rows={week.started} inferred="inferred from Steam playtime" />,
      week.started.length,
    ],
    ["Finished", <Marks rows={week.finished} />, week.finished.length],
    ["Abandoned", <Marks rows={week.abandoned} />, week.abandoned.length],
  ];
  return (
    <section className="settings-card history-week" aria-label={`Week of ${shortDate(week.start)}`}>
      <h3>
        Week of {shortDate(week.start)}
        {week.minutes > 0 && <span className="history-total">{duration(week.minutes)} played</span>}
      </h3>
      {groups
        .filter(([, , n]) => n > 0)
        .map(([label, list]) => (
          <div className="history-group" key={label}>
            <h4>{label}</h4>
            {list}
          </div>
        ))}
    </section>
  );
}

export default function History() {
  const [page, setPage] = useState<HistoryPage | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    api
      .history(0, controller.signal)
      .then(setPage)
      .catch((err) => {
        if (!controller.signal.aborted)
          setError(err instanceof Error ? err.message : "Couldn’t load history");
      });
    return () => controller.abort();
  }, []);

  async function loadOlder() {
    if (!page) return;
    setLoadingMore(true);
    try {
      const next = await api.history(page.weeks.length);
      setPage({ ...next, weeks: [...page.weeks, ...next.weeks] });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn’t load history");
    } finally {
      setLoadingMore(false);
    }
  }

  if (error && !page) return <div className="notice error">{error}</div>;
  if (!page) return <SkeletonGrid count={3} />;

  return (
    <>
      <h2>History</h2>
      <p className="hint">
        {page.since ? `Recorded since ${shortDate(page.since, true)}. ` : ""}
        Steam reports total playtime, so hours are counted when a sync sees them and labelled by the
        syncs either side. Finishes go by their finish date, as on Stats.
      </p>
      {page.weeks.length === 0 ? (
        <div className="empty">
          Nothing recorded yet. The first Steam sync notes where each game&rsquo;s playtime stands;
          hours show up here from the sync after that. Starting, finishing or dropping a game shows
          up straight away.
        </div>
      ) : (
        page.weeks.map((w) => <Week key={w.start} week={w} />)
      )}
      {error && <div className="notice error">{error}</div>}
      {page.more && (
        <button className="btn secondary" onClick={loadOlder} disabled={loadingMore}>
          {loadingMore ? "Loading…" : "Older weeks"}
        </button>
      )}
    </>
  );
}
