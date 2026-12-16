import { useEffect, useState } from "react";
import { api, type ContinuingGame, type Activity } from "../api";
import GameCard from "../components/GameCard";
import SkeletonGrid from "../components/SkeletonGrid";

const groups: [Activity, string][] = [
  ["recent", "Recently played"],
  ["ongoing", "In progress"],
  // After the games under way and before the stalled ones: a disc at your
  // place is something to play or hand back soon.
  ["borrowed", "Borrowed"],
  ["stalled", "Stalled · 90+ days"],
];

export default function Continue() {
  const [games, setGames] = useState<ContinuingGame[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [revision, refresh] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    api
      .continuing(controller.signal)
      .then((result) => {
        if (controller.signal.aborted) return;
        setGames(result.games);
        setError(null);
      })
      .catch((err) => {
        if (!controller.signal.aborted)
          setError(err instanceof Error ? err.message : "Couldn’t load games");
      });
    return () => controller.abort();
  }, [revision]);

  if (!games && !error) return <SkeletonGrid count={4} />;
  return (
    <>
      <h2>Continue playing</h2>
      {error && (
        <div className="notice error" role="alert">
          {error}{" "}
          <button className="btn secondary" onClick={() => refresh((n) => n + 1)}>
            Retry
          </button>
        </div>
      )}
      {games?.length === 0 && (
        <div className="empty">
          Mark a game as Playing in your Library, sync Steam, or borrow a disc to see games here.
        </div>
      )}
      {!!games?.length && (
        <p className="resume-hint">
          Recent activity covers two weeks. Time left uses the main story estimate and your playtime
          unless you set a percentage.
        </p>
      )}
      {groups.map(([key, title]) => {
        const rows = games?.filter((g) => g.activity === key);
        if (!rows?.length) return null;
        return (
          <section className="resume-group" key={key}>
            <h3>
              {title} <span>{rows.length}</span>
            </h3>
            <div className="grid">
              {rows.map((game) => (
                <GameCard
                  key={game.id}
                  game={game}
                  activity={key}
                  onChanged={() => refresh((n) => n + 1)}
                />
              ))}
            </div>
          </section>
        );
      })}
    </>
  );
}
