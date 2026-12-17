import { useEffect, useState } from "react";
import {
  api,
  type Game,
  type GameSourcesResponse,
  type MetadataField,
  type MetadataSource,
  type OverrideField,
  type ProviderValues,
  type RefreshOutcome,
  type SourceEntry,
} from "../api";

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
const hours = (h: number | null | undefined) => (h != null ? `${h}h` : null);

/** Values the sources supplied and you can't correct: ratings are opinions, a cover is art. */
const FETCHED_ROWS: Row[] = [
  // One row per value: each is refreshed on its own, so each has its own date.
  {
    label: "IGDB critics",
    field: "igdb_critic",
    value: (g) => g.igdb_critic_rating?.toString() ?? null,
  },
  {
    label: "IGDB players",
    field: "igdb_user",
    value: (g) => g.igdb_user_rating?.toString() ?? null,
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
];

type Kind = "hours" | "date" | "list" | "modes";

interface CorrectableRow {
  label: string;
  field: OverrideField;
  kind: Kind;
  /** The value, provider's or yours, as the panel words it. */
  show: (v: ProviderValues[OverrideField] | undefined) => string | null;
}

const showList = (v: unknown) => (Array.isArray(v) ? list(v as string[]) : null);
const showHours = (v: unknown) => hours(typeof v === "number" ? v : null);
const showText = (v: unknown) => (typeof v === "string" ? v : null);

/**
 * The facts you can correct (session 13). Each row shows what the sources
 * said and who said it; a correction sits above that rather than replacing
 * it, so you can see what you're overruling.
 */
const CORRECTABLE_ROWS: CorrectableRow[] = [
  { label: "Main story", field: "hltb_main", kind: "hours", show: showHours },
  { label: "Main + extras", field: "hltb_extra", kind: "hours", show: showHours },
  { label: "Completionist", field: "hltb_completionist", kind: "hours", show: showHours },
  { label: "Genres", field: "genres", kind: "list", show: showList },
  { label: "Tags", field: "tags", kind: "list", show: showList },
  // Read from the genres and tags, the same way the Friends filters read them.
  { label: "Play modes", field: "play_modes", kind: "modes", show: showList },
  { label: "Release date", field: "release_date", kind: "date", show: showText },
];

const COVER_ROW: Row = {
  label: "Cover",
  field: "cover",
  value: (g) => (g.cover_url ? "yes" : null),
};

/**
 * The play modes offered when correcting, named the way Steam names them so
 * they read like the tags beside them. Session 14 splits co-op by online and
 * local, which is why both are here rather than a bare "Co-op".
 */
export const PLAY_MODE_CHOICES = [
  "Online Co-op",
  "Local Co-op",
  "Online PvP",
  "Local multiplayer",
  "MMO",
];

/** A list typed into one box: commas separate, blanks go. */
const splitList = (text: string) =>
  text
    .split(",")
    .map((t) => t.trim())
    .filter(Boolean);

function Credit({ entries }: { entries: SourceEntry[] }) {
  return (
    <span className="source-credit">
      {entries.map((e, i) => (
        <span
          key={e.source}
          className={tentative(e) ? "tentative" : e.source === "unknown" ? "muted" : ""}
        >
          {i > 0 && " + "}
          {describeSource(e)}
        </span>
      ))}
    </span>
  );
}

/** The editor for one correction, prefilled with what the game says now. */
function CorrectionForm({
  row,
  current,
  title,
  saving,
  onSave,
  onCancel,
}: {
  row: CorrectableRow;
  current: unknown;
  title: string;
  saving: boolean;
  onSave: (value: number | string | string[]) => void;
  onCancel: () => void;
}) {
  const initial =
    row.kind === "list"
      ? ((current as string[] | undefined) ?? []).join(", ")
      : current == null
        ? ""
        : String(current);
  const [text, setText] = useState(initial);
  const [modes, setModes] = useState<string[]>(
    row.kind === "modes" && Array.isArray(current) ? (current as string[]) : [],
  );
  const name = `${row.label} for ${title}`;
  // Modes the game already has keep a box of their own, so saving without
  // touching them doesn't quietly drop "Co-op".
  const choices = [
    ...PLAY_MODE_CHOICES,
    ...modes.filter((m) => !PLAY_MODE_CHOICES.some((c) => c.toLowerCase() === m.toLowerCase())),
  ];

  function submit(e: React.FormEvent) {
    e.preventDefault();
    if (row.kind === "modes") return onSave(modes);
    if (row.kind === "list") return onSave(splitList(text));
    if (row.kind === "hours") return onSave(Number(text));
    onSave(text);
  }

  return (
    <form className="correction-form" onSubmit={submit}>
      {row.kind === "modes" ? (
        <fieldset>
          <legend className="sr-only">{name}</legend>
          {choices.map((m) => (
            <label key={m}>
              <input
                type="checkbox"
                checked={modes.some((x) => x.toLowerCase() === m.toLowerCase())}
                onChange={(e) =>
                  setModes((now) =>
                    e.target.checked
                      ? [...now, m]
                      : now.filter((x) => x.toLowerCase() !== m.toLowerCase()),
                  )
                }
              />
              {m}
            </label>
          ))}
          {!modes.length && <span className="muted">None: single-player only.</span>}
        </fieldset>
      ) : (
        <input
          aria-label={name}
          type={row.kind === "hours" ? "number" : row.kind === "date" ? "date" : "text"}
          min={row.kind === "hours" ? 0.1 : undefined}
          max={row.kind === "hours" ? 1000 : undefined}
          step={row.kind === "hours" ? 0.1 : undefined}
          required={row.kind !== "list"}
          placeholder={row.kind === "list" ? "Comma-separated" : undefined}
          value={text}
          onChange={(e) => setText(e.target.value)}
        />
      )}
      <span className="correction-actions">
        <button type="submit" disabled={saving}>
          {saving ? "Saving…" : "Save"}
        </button>
        <button type="button" onClick={onCancel} disabled={saving}>
          Cancel
        </button>
      </span>
    </form>
  );
}

function outcomeText(o: RefreshOutcome): string {
  const names = (xs: MetadataSource[]) => [...new Set(xs)].map((s) => SOURCE_LABEL[s]).join(", ");
  const parts = [o.answered.length ? `Answered: ${names(o.answered)}.` : "Nothing new found."];
  for (const f of o.failed) parts.push(`${SOURCE_LABEL[f.source]} didn't answer (${f.message}).`);
  return parts.join(" ");
}

export default function GameSources({
  game,
  onLoaded,
  onRefreshed,
}: {
  game: Game;
  /** The game as the server has it now, which may be newer than the card's copy. */
  onLoaded: (game: Game) => void;
  /** A refresh or a correction changed the game. */
  onRefreshed: (game: Game) => void;
}) {
  // The values and their sources are rendered from one response, never the
  // card's copy beside fresh sources: an enrichment run since the card loaded
  // would pair an old score with its new source.
  const [data, setData] = useState<GameSourcesResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [outcome, setOutcome] = useState<string | null>(null);
  const [editing, setEditing] = useState<OverrideField | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let live = true;
    api
      .gameSources(game.id)
      .then((r) => {
        if (!live) return;
        setData(r);
        onLoaded(r.game);
      })
      .catch((err: unknown) => live && setError(err instanceof Error ? err.message : String(err)));
    return () => {
      live = false;
    };
    // Loaded when the panel opens; onLoaded changing identity isn't a reason to reload.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [game.id]);

  async function refresh() {
    setRefreshing(true);
    setOutcome(null);
    try {
      const r = await api.refreshGame(game.id);
      setData(r);
      setOutcome(outcomeText(r.outcome));
      setError(null);
      onRefreshed(r.game);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Refresh failed");
    } finally {
      setRefreshing(false);
    }
  }

  async function correct(field: OverrideField, value: number | string | string[] | null) {
    setSaving(true);
    try {
      const r = await api.setOverrides(game.id, { [field]: value });
      setData(r);
      setEditing(null);
      setError(null);
      onRefreshed(r.game);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't save that correction");
    } finally {
      setSaving(false);
    }
  }

  const fetched = (rows: Row[]) =>
    data
      ? rows
          .filter((r) => data.fields[r.field].has_value)
          .map((r) => (
            <div key={r.field} className="source-row">
              <dt>{r.label}</dt>
              <dd>
                {r.value(data.game) && <span className="source-value">{r.value(data.game)}</span>}
                <Credit entries={data.fields[r.field].sources} />
              </dd>
            </div>
          ))
      : null;

  return (
    <section className="sources" aria-label={`Sources for ${game.title}`}>
      {error && <div className="card-error">{error}</div>}
      {!data && !error && <div className="muted">Loading sources…</div>}
      {data && (
        <dl>
          {fetched(FETCHED_ROWS)}
          {CORRECTABLE_ROWS.map((r) => {
            const mine = data.game.overrides[r.field];
            const theirs = r.show(data.provider[r.field]);
            const sources = data.fields[r.field];
            const name = `${r.label} for ${game.title}`;
            // Play modes are read from the tags and genres, so correcting
            // those can change them without a play-mode correction of its own.
            const fromLists =
              r.field === "play_modes" &&
              mine === undefined &&
              (data.game.overrides.tags !== undefined || data.game.overrides.genres !== undefined);
            const shown = fromLists ? data.game.play_modes : mine;
            const overruled = shown !== undefined;
            return (
              <div key={r.field} className="source-row">
                <dt>{r.label}</dt>
                <dd>
                  {overruled && (
                    <span className="source-value source-override">
                      {r.show(shown) ?? (r.kind === "modes" ? "single-player only" : "none")}
                      <span className="override-tag">
                        {fromLists ? " · from your corrected tags" : " · your correction"}
                      </span>
                    </span>
                  )}
                  <span className={overruled ? "source-hidden" : "source-provider"}>
                    {overruled && <span className="muted">Sources say: </span>}
                    {theirs && <span className="source-value">{theirs}</span>}
                    {sources.has_value ? (
                      <>
                        {overruled && " — "}
                        <Credit entries={sources.sources} />
                      </>
                    ) : (
                      <span className="muted">nothing fetched</span>
                    )}
                  </span>
                  {editing === r.field ? (
                    <CorrectionForm
                      row={r}
                      current={
                        mine ??
                        (r.field === "play_modes" ? data.game.play_modes : data.provider[r.field])
                      }
                      title={game.title}
                      saving={saving}
                      onSave={(v) => void correct(r.field, v)}
                      onCancel={() => setEditing(null)}
                    />
                  ) : (
                    <span className="correction-actions">
                      <button
                        className="link-button"
                        aria-label={`Correct ${name}`}
                        onClick={() => setEditing(r.field)}
                        disabled={saving}
                      >
                        ✎ Correct
                      </button>
                      {mine !== undefined && (
                        <button
                          className="link-button"
                          aria-label={`Clear your correction to ${name}`}
                          title="Go back to what the sources say"
                          onClick={() => void correct(r.field, null)}
                          disabled={saving}
                        >
                          Clear
                        </button>
                      )}
                    </span>
                  )}
                </dd>
              </div>
            );
          })}
          {fetched([COVER_ROW])}
        </dl>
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
