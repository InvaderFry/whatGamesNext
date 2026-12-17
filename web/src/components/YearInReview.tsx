import { useEffect, useState } from "react";
import { api, type YearInReview as Review } from "../api";
import { BarList } from "./BarList";
import { shortDate } from "../historyFormat";

/**
 * The year as the activity history saw it (session 16). Finishes count by
 * finish date, exactly as Stats' per-year chart does, so the two agree; hours
 * only exist from when recording began, and the card says so rather than
 * printing zeros for a year it never watched.
 */
export default function YearInReview() {
  // Null until picked: the server chooses this year, filed as it files
  // entries, so a browser on the other side of midnight UTC can't ask for one
  // the server hasn't reached.
  const [year, setYear] = useState<number | null>(null);
  const [review, setReview] = useState<Review | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    api
      .yearInReview(year, controller.signal)
      .then((r) => {
        setReview(r);
        setError(null);
      })
      .catch((err) => {
        if (!controller.signal.aborted)
          setError(err instanceof Error ? err.message : "Couldn’t load the year");
      });
    return () => controller.abort();
  }, [year]);

  const since = review?.since ? shortDate(review.since, true) : null;

  return (
    <section className="settings-card year-review" aria-labelledby="year-review-heading">
      <div className="year-review-head">
        <h3 id="year-review-heading">Year in review</h3>
        {review && review.years.length > 1 && (
          <select
            aria-label="Year"
            value={review.year}
            onChange={(e) => setYear(Number(e.target.value))}
          >
            {review.years.map((y) => (
              <option key={y} value={y}>
                {y}
              </option>
            ))}
          </select>
        )}
      </div>
      {error && <div className="notice error">{error}</div>}
      {!review && !error && <p className="hint">Loading…</p>}
      {review && <Body review={review} since={since} />}
    </section>
  );
}

function Body({ review, since }: { review: Review; since: string | null }) {
  const { year } = review;
  if (review.empty) {
    return (
      <p className="hint">
        {review.beforeRecording
          ? `Nothing to review for ${year}: history ${since ? `starts on ${since}` : "isn’t being recorded yet"}, and no game has a finish date that year.`
          : `Nothing recorded in ${year} yet. Hours appear once a Steam sync sees them; finishes once you mark a game finished.`}
      </p>
    );
  }

  const tiles: [string | number, string][] = [];
  if (!review.beforeRecording) {
    tiles.push([`${review.hours}h`, `played, across ${plural(review.gamesPlayed, "game")}`]);
    tiles.push([review.started, "started"]);
  }
  tiles.push([review.finished, "finished"]);
  if (!review.beforeRecording) tiles.push([review.abandoned, "abandoned"]);

  return (
    <>
      {review.beforeRecording ? (
        <p className="hint">
          History wasn&rsquo;t recorded in {year}
          {since ? ` (it starts on ${since})` : ""}, so only finishes are here, from their finish
          dates.
        </p>
      ) : review.partial ? (
        <p className="hint">
          Recording started on {since}, so hours, starts and abandons cover {year} from then on.
          Finishes count by their finish dates, all year.
        </p>
      ) : null}
      <div className="stat-tiles">
        {tiles.map(([value, label]) => (
          <div className="stat-tile" key={label}>
            <div className="stat-value">{value}</div>
            <div className="stat-label">{label}</div>
          </div>
        ))}
      </div>
      {review.longestFinished && (
        <p className="hint">
          The longest game you finished: <b>{review.longestFinished.title}</b>,{" "}
          {review.longestFinished.hours}h of main story.
        </p>
      )}
      {review.mostPlayed.length > 0 && (
        <>
          <h4>Most played</h4>
          <BarList rows={review.mostPlayed.map((g) => ({ label: g.title, value: g.hours }))} />
        </>
      )}
      {review.genres.length > 0 && (
        <>
          <h4>Genres</h4>
          <p className="hint">
            Hours by genre. A game with several counts under each, so these overlap.
          </p>
          <BarList rows={review.genres.map((g) => ({ label: g.genre, value: g.hours }))} />
        </>
      )}
      {!review.beforeRecording && (
        <p className="hint">
          Hours count on the day a sync saw them, so a sync early in January can carry the last
          evenings of December.
        </p>
      )}
    </>
  );
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;
