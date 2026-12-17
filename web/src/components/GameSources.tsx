import { useEffect, useState } from "react";
import {
  api,
  type Game,
  type GameSources as Sources,
  type MetadataField,
  type MetadataSource,
  type RefreshOutcome,
  type SourceEntry,
} from "../api";
import { playModes } from "../../../server/src/lib/playModes";

/**
 * Where each enriched fact on a game came from and how old it is (session 12),
 * so a wrong tag or length can be traced to the source that said it. The
 * server works out what each label may claim (lib/provenance.ts); this only
 * words it.
 */

const SOURCE_LABEL: Record<MetadataSource, string> = {
  igdb: "IGDB",
  steam: "Steam",
  rawg: "RAWG",
  hltb: "HowLongToBeat",
  demo: "demo data",
  unknown: "source unknown",
};

const DAY = 86_400_000;

/** "today", "3 weeks ago": how old a value is matters more than its exact day. */
export function ago(iso: string, now = Date.now()): string {
  const days = Math.floor((now - new Date(iso).getTime()) / DAY);
  if (days <= 0) return "today";
  if (days === 1) return "yesterday";
  if (days < 14) return `${days} days ago`;
  if (days < 60) return `${Math.round(days / 7)} weeks ago`;
  if (days < 730) return `${Math.round(days / 30)} months ago`;
  return `${Math.round(days / 365)} years ago`;
}

/** How the source found the game. A title match is a guess, and says how close. */
function matchText(e: SourceEntry): string | null {
  switch (e.matched_by) {
    case "igdb_id":
      return "by IGDB id";
    case "steam_appid":
      return "by Steam id";
    case "igdb_link":
      return "via IGDB's Steam link";
    case "title": {
      const pct = e.match_similarity == null ? null : Math.round(e.match_similarity * 100);
      if (pct == null || pct >= 100 || !e.matched_name) return "matched by title";
      return `matched by title to “${e.matched_name}” (${pct}% alike)`;
    }
    default:
      return null;
  }
}

/** One source's credit: "IGDB, 3 weeks ago, matched by title". */
export function describeSource(e: SourceEntry, now = Date.now()): string {
  if (e.source === "unknown") return "source unknown";
  const parts = [SOURCE_LABEL[e.source]];
  if (e.answered_at) parts.push(ago(e.answered_at, now));
  const match = matchText(e);
  if (match) parts.push(match);
  return parts.join(", ");
}

/** A guess worth flagging: matched by title to a name that isn't the same. */
const tentative = (e: SourceEntry) =>
  e.matched_by === "title" && e.match_similarity != null && e.match_similarity < 1;

interface Row {
  label: string;
  field: MetadataField;
  value: (g: Game) => string | null;
}

const list = (values: string[]) => (values.length ? values.join(", ") : null);

const ROWS: Row[] = [
  {
    label: "IGDB ratings",
    field: "igdb_rating",
    value: (g) =>
      [
        g.igdb_critic_rating != null ? `critics ${g.igdb_critic_rating}` : null,
        g.igdb_user_rating != null ? `players ${g.igdb_user_rating}` : null,
      ]
        .filter(Boolean)
        .join(", ") || null,
  },
  { label: "Metacritic", field: "metacritic", value: (g) => g.metacritic?.toString() ?? null },
  {
    label: "Steam reviews",
    field: "steam_reviews",
    value: (g) => (g.steam_review_pct != null ? `${g.steam_review_pct}% positive` : null),
  },
  {
    label: "RAWG rating",
    field: "rawg_rating",
    value: (g) => (g.rawg_rating != null ? `${g.rawg_rating}/5` : null),
  },
  {
    label: "Length",
    field: "hltb",
    value: (g) =>
      [
        g.hltb_main != null ? `${g.hltb_main}h main` : null,
        g.hltb_extra != null ? `${g.hltb_extra}h extra` : null,
        g.hltb_completionist != null ? `${g.hltb_completionist}h 100%` : null,
      ]
        .filter(Boolean)
        .join(", ") || null,
  },
  { label: "Genres", field: "genres", value: (g) => list(g.genres) },
  { label: "Tags", field: "tags", value: (g) => list(g.tags) },
  // Read from the genres and tags, the same way the Friends filters read them.
  {
    label: "Play modes",
    field: "play_modes",
    value: (g) => list(playModes([...g.tags, ...g.genres])),
  },
  { label: "Release date", field: "release_date", value: (g) => g.release_date },
  { label: "Cover", field: "cover", value: (g) => (g.cover_url ? "yes" : null) },
];

function outcomeText(o: RefreshOutcome): string {
  const names = (xs: MetadataSource[]) => [...new Set(xs)].map((s) => SOURCE_LABEL[s]).join(", ");
  const parts = [o.answered.length ? `Answered: ${names(o.answered)}.` : "Nothing new found."];
  for (const f of o.failed) parts.push(`${SOURCE_LABEL[f.source]} didn't answer (${f.message}).`);
  return parts.join(" ");
}

export default function GameSources({
  game,
  onRefreshed,
}: {
  game: Game;
  onRefreshed: (game: Game) => void;
}) {
  const [fields, setFields] = useState<Sources | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [outcome, setOutcome] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    api
      .gameSources(game.id)
      .then((r) => live && setFields(r.fields))
      .catch((err: unknown) => live && setError(err instanceof Error ? err.message : String(err)));
    return () => {
      live = false;
    };
  }, [game.id]);

  async function refresh() {
    setRefreshing(true);
    setOutcome(null);
    try {
      const r = await api.refreshGame(game.id);
      setFields(r.fields);
      setOutcome(outcomeText(r.outcome));
      setError(null);
      onRefreshed(r.game);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Refresh failed");
    } finally {
      setRefreshing(false);
    }
  }

  return (
    <section className="sources" aria-label={`Sources for ${game.title}`}>
      {error && <div className="card-error">{error}</div>}
      {!fields && !error && <div className="muted">Loading sources…</div>}
      {fields && (
        <dl>
          {ROWS.filter((r) => fields[r.field].has_value).map((r) => (
            <div key={r.field} className="source-row">
              <dt>{r.label}</dt>
              <dd>
                {r.value(game) && <span className="source-value">{r.value(game)}</span>}
                <span className="source-credit">
                  {fields[r.field].sources.map((e, i) => (
                    <span
                      key={e.source}
                      className={tentative(e) ? "tentative" : e.source === "unknown" ? "muted" : ""}
                    >
                      {i > 0 && " + "}
                      {describeSource(e)}
                    </span>
                  ))}
                </span>
              </dd>
            </div>
          ))}
        </dl>
      )}
      {fields && !Object.values(fields).some((f) => f.has_value) && (
        <div className="muted">Nothing fetched for this game yet.</div>
      )}
      <div className="sources-actions">
        <button
          disabled={refreshing}
          aria-label={`Refresh ${game.title} from every source`}
          title="Ask IGDB, Steam, RAWG and HowLongToBeat about this game again, now"
          onClick={() => void refresh()}
        >
          {refreshing ? "Asking the sources…" : "↻ Refresh this game"}
        </button>
        {outcome && (
          <span role="status" className="muted">
            {outcome}
          </span>
        )}
      </div>
    </section>
  );
}
