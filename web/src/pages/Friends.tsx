import { useEffect, useId, useMemo, useRef, useState } from "react";
import { api, STORE_LABEL, type TogetherCandidate } from "../api";
import { compareLibraries, parseLibrary, type SharedGame, type Skipped } from "../comparison";
import { playTogether, type TogetherEntry } from "../together";
import { isCoop, playModes } from "../../../server/src/lib/playModes";

type Mode = "all" | "multi" | "coop" | "online" | "local";
// Online and Local co-op only list games whose labels say so (playModes.ts);
// one tagged plain "Co-op" stays under Co-op rather than being guessed into one.
const modes: [Mode, string][] = [
  ["all", "All games"],
  ["multi", "Multiplayer"],
  ["coop", "Co-op"],
  ["online", "Online co-op"],
  ["local", "Local co-op"],
];
type Row = { mine: SharedGame; friend?: SharedGame };

function Results({
  title,
  rows,
  mode,
  query,
  possible = false,
}: {
  title: string;
  rows: Row[];
  mode: Mode;
  query: string;
  possible?: boolean;
}) {
  const [limit, setLimit] = useState(40);
  const shown = rows
    .map(({ mine, friend }) => ({
      mine,
      friend,
      // A title resemblance isn't enough evidence to borrow the other game's tags.
      tags: friend && !possible ? playModes([...mine.tags, ...friend.tags]) : mine.tags,
      coop: friend && !possible ? [...new Set([...mine.coop, ...friend.coop])] : mine.coop,
    }))
    .filter(
      ({ mine, friend, tags, coop }) =>
        (mode === "all" ||
          (mode === "multi" && tags.length > 0) ||
          (mode === "coop" && tags.some(isCoop)) ||
          ((mode === "online" || mode === "local") && coop.includes(mode))) &&
        [mine, friend].some((g) => g?.title.toLowerCase().includes(query.trim().toLowerCase())),
    );
  if (!rows.length) return null;
  return (
    <section className="friends-results">
      <h3>
        {title}{" "}
        <small>
          {shown.length} of {rows.length}
        </small>
      </h3>
      {possible && <p>Only the titles match. Check the edition with your friend before playing.</p>}
      {!shown.length && <p>No games fit these filters. Try All games or clear your search.</p>}
      <ul>
        {shown.slice(0, limit).map(({ mine, friend, tags }, i) => (
          <li key={i}>
            <div>
              <strong>{mine.title}</strong>
              <small>
                {STORE_LABEL[mine.store]}
                {mine.release_year && ` · ${mine.release_year}`}
                {friend && (
                  <>
                    {" "}
                    · Friend: {friend.title !== mine.title && `${friend.title} · `}
                    {STORE_LABEL[friend.store]}
                    {friend.release_year && ` · ${friend.release_year}`}
                  </>
                )}
              </small>
            </div>
            <div className="badges">
              {tags.length ? (
                tags.map((tag) => (
                  <span key={tag} className="badge">
                    {tag}
                  </span>
                ))
              ) : (
                <small>No multiplayer tags</small>
              )}
            </div>
            {mine.steam_appid && (
              <a
                className="btn secondary"
                href={`steam://rungameid/${mine.steam_appid}`}
                aria-label={`Launch ${mine.title} in Steam`}
              >
                ▶ Play
              </a>
            )}
          </li>
        ))}
      </ul>
      {shown.length > limit && (
        <button className="btn secondary" onClick={() => setLimit((v) => v + 40)}>
          Show more
        </button>
      )}
    </section>
  );
}

const describe = (g: SharedGame) =>
  [
    g.title,
    STORE_LABEL[g.store],
    g.release_year,
    g.steam_appid && `Steam app ${g.steam_appid}`,
    g.epic_app_name && `Epic ID ${g.epic_app_name}`,
  ]
    .filter(Boolean)
    .join(" · ");

/**
 * Why each near-miss wasn't matched, so a missing shared game can be traced
 * to a duplicate or a wrong ID rather than looking like a bug. Folded away:
 * it's for checking, not for picking what to play, and filters don't apply.
 */
function SkippedList({ rows }: { rows: Skipped[] }) {
  if (!rows.length) return null;
  return (
    <details className="friends-skipped">
      <summary>
        Skipped <small>{rows.length}</small>
      </summary>
      <ul>
        {rows.map(({ mine, reason, candidates }, i) => (
          <li key={i}>
            <strong>{mine.title}</strong>
            <p>{reason}</p>
            <small>Your copy: {describe(mine)}</small>
            {candidates.map((c, j) => (
              <small key={j}>Friend’s: {describe(c)}</small>
            ))}
          </li>
        ))}
      </ul>
    </details>
  );
}

/** Enough to choose from at a glance; the rest are a click away. */
const TOGETHER_PAGE = 8;

function TogetherList({
  title,
  intro,
  empty,
  entries,
}: {
  title: string;
  intro: string;
  empty: string;
  entries: TogetherEntry[];
}) {
  const [limit, setLimit] = useState(TOGETHER_PAGE);
  const heading = useId();
  return (
    <section className="together-list" aria-labelledby={heading}>
      <h4 id={heading}>
        {title} <small>{entries.length}</small>
      </h4>
      <p>{intro}</p>
      {!entries.length && <p>{empty}</p>}
      <ol>
        {entries.slice(0, limit).map(({ rec, tags, friend, tentative }) => {
          const g = rec.game;
          return (
            <li key={g.id}>
              <div>
                <strong>{g.title}</strong>
                <small>{rec.reason}</small>
                {friend && friend.title !== g.title && <small>Friend’s copy: {friend.title}</small>}
              </div>
              <div className="badges">
                {tentative && (
                  <span
                    className="badge warn"
                    title="Matched by title only. Check the edition with your friend."
                  >
                    Tentative match
                  </span>
                )}
                {g.ownership === "borrowable" && <span className="badge warn">Borrow first</span>}
                {g.ownership === "borrowed" && <span className="badge">Borrowed</span>}
                {tags.map((tag) => (
                  <span key={tag} className="badge">
                    {tag}
                  </span>
                ))}
              </div>
              {g.steam_appid && (
                <a
                  className="btn secondary"
                  href={`steam://rungameid/${g.steam_appid}`}
                  aria-label={`Launch ${g.title} in Steam`}
                >
                  ▶ Play
                </a>
              )}
            </li>
          );
        })}
      </ol>
      {entries.length > limit && (
        <button className="btn secondary" onClick={() => setLimit((v) => v + TOGETHER_PAGE)}>
          Show more
        </button>
      )}
    </section>
  );
}

/**
 * What to play together, from the loaded comparison. The ranked candidates
 * come from the server with no parameters; the friend's file is only ever
 * read here, in the tab (session 15).
 */
function PlayTogether({ matches }: { matches: ReturnType<typeof compareLibraries> }) {
  const [candidates, setCandidates] = useState<TogetherCandidate[] | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    api
      .together(controller.signal)
      .then((body) => {
        if (!controller.signal.aborted) setCandidates(body.results);
      })
      .catch(() => {
        if (!controller.signal.aborted) setFailed(true);
      });
    return () => controller.abort();
  }, []);
  const lists = useMemo(
    () => (candidates ? playTogether(candidates, matches) : null),
    [candidates, matches],
  );
  return (
    <section className="together" aria-labelledby="together-heading">
      <h3 id="together-heading">What to play together</h3>
      {failed ? (
        <p className="notice error" role="alert">
          Couldn’t rank your multiplayer games.
        </p>
      ) : !lists ? (
        <p>Ranking your multiplayer games…</p>
      ) : (
        <div className="together-lists">
          <TogetherList
            title="Online, you both own it"
            intro="Games in both libraries whose tags say they play online, best pick first. Finished and set-aside games are left out."
            empty="No game you both own is tagged for online play. Plain Co-op games may still work: check Confirmed matches below."
            entries={lists.online}
          />
          <TogetherList
            title="On one screen, your copy"
            intro="Games you can play side by side at your place, including discs from the borrowed shelf. Your friend doesn’t need a copy."
            empty="None of your games is tagged for local or split-screen play."
            entries={lists.local}
          />
        </div>
      )}
    </section>
  );
}

export default function Friends() {
  const [mine, setMine] = useState<SharedGame[] | null>(null);
  const [friend, setFriend] = useState<SharedGame[] | null>(null);
  const [mode, setMode] = useState<Mode>("multi");
  // Once someone picks a filter, loading or clearing a file mustn't quietly swap it back.
  const picked = useRef(false);
  const [query, setQuery] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [attempt, retry] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    api
      .friendsLibrary(controller.signal)
      .then((text) => {
        if (!controller.signal.aborted) setMine(parseLibrary(text));
      })
      .catch(() => {
        if (!controller.signal.aborted) setError("Couldn’t load your library.");
      });
    return () => controller.abort();
  }, [attempt]);
  const matches = useMemo(
    () => (mine && friend ? compareLibraries(mine, friend) : null),
    [mine, friend],
  );
  function clear() {
    setFriend(null);
    setError("");
    if (!picked.current) setMode("multi");
    setQuery("");
  }
  async function open(file: File) {
    clear();
    setBusy(true);
    try {
      if (file.size > 20 * 1024 * 1024) throw new Error("Choose an export under 20 MB.");
      const games = parseLibrary(await file.text());
      setFriend(games);
      if (!picked.current) setMode("all");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn’t read the file.");
    } finally {
      setBusy(false);
    }
  }
  if (!mine)
    return error ? (
      <div className="notice error" role="alert">
        {error}{" "}
        <button
          className="btn secondary"
          onClick={() => {
            setError("");
            retry((v) => v + 1);
          }}
        >
          Retry
        </button>
      </div>
    ) : (
      <p>Loading your library…</p>
    );
  return (
    <div className="friends">
      <h2>Play together</h2>
      <div className="friends-panel">
        <div>
          <h3>Compare libraries</h3>
          <p>
            Choose a friend’s JSON or CSV library export. It stays in this browser tab and clears
            when you leave Friends.
          </p>
          <label className="btn">
            Compare a friend’s file
            <input
              type="file"
              accept=".json,.csv"
              disabled={busy}
              onChange={(e) => {
                const file = e.target.files?.[0];
                e.target.value = "";
                if (file) void open(file);
              }}
            />
          </label>
          {matches && (
            <button className="btn secondary" onClick={clear}>
              Clear comparison
            </button>
          )}
        </div>
        <div>
          <h3>Share yours</h3>
          <p>
            Send your friend a list of visible titles, stores, game IDs, release years and play
            modes. Notes and play history stay private.
          </p>
          <a className="btn secondary" href={api.friendsDownload} download>
            Save Friends JSON
          </a>
        </div>
      </div>
      {error && (
        <p className="notice error" role="alert">
          {error}
        </p>
      )}
      {busy && <p role="status">Comparing…</p>}
      <div className="toolbar">
        <div className="mode-chips" role="group" aria-label="Play mode">
          {modes.map(([key, label]) => (
            <button
              key={key}
              className={mode === key ? "active" : ""}
              aria-pressed={mode === key}
              onClick={() => {
                picked.current = true;
                setMode(key);
              }}
            >
              {label}
            </button>
          ))}
        </div>
        <input
          type="text"
          aria-label="Search games"
          placeholder="Search games"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
      </div>
      <p>
        Multiplayer includes co-op. Online and Local co-op list only games whose tags say so; plain
        Co-op can be either. Tags can be incomplete and don’t guarantee cross-platform play.
      </p>
      {matches ? (
        <>
          <p role="status">
            {matches.confirmed.length} shared by store ID · {matches.possible.length} to check by
            title · {matches.skipped.length} ambiguous or conflicting results skipped
          </p>
          {!matches.confirmed.length && !matches.possible.length && (
            <p>No shared games found in this export.</p>
          )}
          <PlayTogether matches={matches} />
          <Results title="Confirmed matches" rows={matches.confirmed} mode={mode} query={query} />
          <Results
            title="Possible matches"
            possible
            rows={matches.possible}
            mode={mode}
            query={query}
          />
          <SkippedList rows={matches.skipped} />
        </>
      ) : mine.length ? (
        <Results
          title="Your library"
          rows={mine.map((game) => ({ mine: game }))}
          mode={mode}
          query={query}
        />
      ) : (
        <p>Sync or add games in Settings to get started.</p>
      )}
    </div>
  );
}
