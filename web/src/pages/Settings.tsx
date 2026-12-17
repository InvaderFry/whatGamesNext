import { useCallback, useEffect, useRef, useState } from "react";
import {
  api,
  ApiError,
  PLATFORM_LABEL,
  STORE_LABEL,
  type LibraryExportOptions,
  type MergeNote,
  type RestoreConflict,
  type RestoreField,
  type RestorePreview,
  type RestoreSummary,
  type SettingsMap,
  type SyncResult,
  type SyncStatus,
} from "../api";
import RecapSettings from "../components/RecapSettings";
import ShelfPanel from "../components/ShelfPanel";
import { shortDate } from "../historyFormat";

function formatEta(seconds: number): string {
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  return `${hours}h ${minutes % 60}m`;
}

function formatWhen(iso: string): string {
  const minutes = Math.round((Date.now() - new Date(iso).getTime()) / 60000);
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  return new Date(iso).toLocaleDateString();
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

/** One line on how the last run went, worded for the kind of run it was. */
function describeLastRun(run: NonNullable<SyncStatus["lastRun"]>, pending: number): string {
  const failed = run.failed > 0 ? `, ${run.failed} failed` : "";
  const when = `finished ${formatWhen(run.finishedAt)}`;
  if (run.kind === "lengths") {
    const stopped = run.cancelled ? " (stopped early)" : "";
    return `Last lengths retry${stopped}: found ${run.lengthsFound ?? 0} of ${run.total}${failed}, ${when}.`;
  }
  if (run.cancelled) {
    return (
      `Last run stopped after ${run.done + run.failed} of ${plural(run.total, "game")}${failed}, ${when}. ` +
      `${pending} still pending; starting again picks them up.`
    );
  }
  // "processed", not "enriched": a game with no ratings source available is
  // worked through successfully but deliberately stays pending.
  return `Last run: ${plural(run.done, "game")} processed${failed}, ${when}.`;
}

/** Naming them beats a count: the usual cause is a store not synced yet, and the titles say which. */
function describeMissing(notFound: string[]): string {
  const names = notFound.slice(0, 5).join(", ");
  const rest = notFound.length > 5 ? ` and ${notFound.length - 5} more` : "";
  return `Not in your library yet: ${names}${rest} — sync first, then restore again.`;
}

/** Fields (and presets) an undo left alone because they'd been changed since the restore. */
function describeConflicts(conflicts: RestoreConflict[], presets: string[] = []): string {
  const items = [
    ...conflicts.map((c) => `${c.title} (${c.fields.map((f) => FIELD_LABEL[f]).join(", ")})`),
    ...presets.map((name) => `preset ${name}`),
  ];
  const rest = items.length > 5 ? ` and ${items.length - 5} more` : "";
  return `Left alone because you've changed them since the restore: ${items.slice(0, 5).join(", ")}${rest}.`;
}

/**
 * "3 games", "1 preset", "2 games and 1 preset", "1 removed-from-shelf entry".
 * Games are always named when nothing else is, so a backup of games reads as
 * it always did.
 */
function countChanges(
  games: number,
  presets = 0,
  removed = 0,
  activity = 0,
  historyStart = false,
): string {
  const parts: string[] = [];
  if (games || (!presets && !removed && !activity && !historyStart))
    parts.push(`${games} game${games === 1 ? "" : "s"}`);
  if (presets) parts.push(`${presets} preset${presets === 1 ? "" : "s"}`);
  if (removed) parts.push(`${removed} removed-from-shelf entr${removed === 1 ? "y" : "ies"}`);
  if (activity) parts.push(`${activity} activity entr${activity === 1 ? "y" : "ies"}`);
  if (historyStart) parts.push("when your history starts");
  return parts.length > 1 ? `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)}` : parts[0];
}

/** Entries a file adds to (or, on undo, takes off) the removed-from-shelf list. */
const removedChanges = (p: RestorePreview) =>
  (p.shelfRemoved?.add.length ?? 0) + (p.shelfRemoved?.drop.length ?? 0);

/** Activity entries a file adds (or, on undo, takes back out). */
const activityChanges = (p: RestorePreview) => (p.activity?.add ?? 0) + (p.activity?.drop ?? 0);

/**
 * Anything at all to apply: a backup can hold nothing but removed-from-shelf
 * or activity entries, or only an earlier start for history its entries
 * already share (a newer backup restored after an older one).
 */
const hasChanges = (p: RestorePreview) =>
  p.games.length > 0 ||
  (p.presets?.length ?? 0) > 0 ||
  removedChanges(p) > 0 ||
  activityChanges(p) > 0 ||
  !!p.activitySince;

function summarizeRestore(r: RestoreSummary): string {
  const parts = [
    `Restored ${countChanges(r.restored, r.presetsRestored, r.shelfRemoved, r.activity, !!r.activitySince)}.`,
  ];
  if (r.unchanged > 0) parts.push(`${r.unchanged} already matched the backup.`);
  // Naming them beats a count: the usual cause is a store not synced yet, and
  // the titles are what tell you which one.
  if (r.notFound.length > 0) parts.push(describeMissing(r.notFound));
  if (r.recoveryFile) {
    parts.push(`What they looked like before is saved in data/backups/${r.recoveryFile}.`);
  }
  return parts.join(" ");
}

const FIELD_LABEL: Record<RestoreField, string> = {
  status: "status",
  status_changed_at: "status set on",
  finished_at: "finished on",
  personal_rating: "your rating",
  progress_pct: "progress (%)",
  notes: "notes",
  queue_position: "shortlist position",
  hidden: "hidden",
  difficulty_override: "difficulty",
  never_recommend: "never recommend",
  taste_feedback: "more/less like this",
  ownership: "borrowed",
  borrowed_at: "borrowed on",
  was_borrowed: "borrowed before",
  shelf_kept: "kept on the shelf",
  hltb_main_override: "your main-story length",
  hltb_extra_override: "your main + extras length",
  hltb_completionist_override: "your completionist length",
  release_date_override: "your release date",
  genres_override: "your genres",
  tags_override: "your tags",
  play_modes_override: "your play modes",
};

/** Long enough to recognise a note, short enough that one game stays one line. */
const PREVIEW_NOTE_CHARS = 60;

function formatRestoreValue(field: RestoreField, value: string | number | null): string {
  if (value == null || value === "") return "none";
  if (
    field === "hidden" ||
    field === "never_recommend" ||
    field === "was_borrowed" ||
    field === "shelf_kept"
  ) {
    return value ? "yes" : "no";
  }
  if (field === "taste_feedback") return value === 1 ? "more like this" : "less like this";
  if (field === "ownership") return value === "borrowed" ? "yes" : "no";
  if (field === "status_changed_at" || field === "finished_at" || field === "borrowed_at") {
    return String(value).slice(0, 10);
  }
  if (field.endsWith("_override") && field.startsWith("hltb_")) return `${value}h`;
  // Corrected lists travel as the JSON the database stores.
  if (field === "genres_override" || field === "tags_override" || field === "play_modes_override") {
    try {
      const items = JSON.parse(String(value)) as string[];
      return items.length ? items.join(", ") : "none";
    } catch {
      return String(value);
    }
  }
  if (field === "notes") {
    const text = String(value).replace(/\s+/g, " ");
    return `“${text.length > PREVIEW_NOTE_CHARS ? `${text.slice(0, PREVIEW_NOTE_CHARS)}…` : text}”`;
  }
  return String(value);
}

/** Games listed in the preview before the rest are summed up as a count. */
const PREVIEW_GAMES_SHOWN = 50;

interface PendingRestore {
  fileName: string;
  text: string;
  preview: RestorePreview;
}

interface SettingField {
  key: keyof SettingsMap;
  label: string;
  help: string;
  /** Masked until asked for. Cover for whoever is stood behind you, no more. */
  secret: boolean;
}

const SETTING_FIELDS: SettingField[] = [
  {
    key: "steam_api_key",
    label: "Steam API key",
    help: "From steamcommunity.com/dev/apikey",
    secret: true,
  },
  {
    key: "steam_id",
    label: "SteamID64",
    help: "Your 17-digit SteamID (steamid.io can find it)",
    // Not a secret: it's the number in your own profile URL, and masking it
    // would imply a secrecy it doesn't have.
    secret: false,
  },
  {
    key: "igdb_client_id",
    label: "IGDB Client ID",
    help: "From a free app at dev.twitch.tv/console — see the README for the steps",
    secret: true,
  },
  {
    key: "igdb_client_secret",
    label: "IGDB Client Secret",
    help: "Same Twitch app: Manage → New Secret",
    secret: true,
  },
  {
    // Backup source, likely to be deprecated — see server/src/sources/rawg.ts.
    key: "rawg_api_key",
    label: "RAWG API key",
    help: "Optional backup — only used when IGDB can't answer, and RAWG is often down",
    secret: true,
  },
];

export default function Settings() {
  const [status, setStatus] = useState<SyncStatus | null>(null);
  const [settings, setSettings] = useState<SettingsMap | null>(null);
  const [drafts, setDrafts] = useState<Partial<Record<keyof SettingsMap, string>>>({});
  const [revealed, setRevealed] = useState<Partial<Record<keyof SettingsMap, boolean>>>({});
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [manualText, setManualText] = useState("");
  const [importText, setImportText] = useState("");
  const [importStore, setImportStore] = useState("gog");
  const [justAdded, setJustAdded] = useState<number | null>(null);
  const [merged, setMerged] = useState<MergeNote[]>([]);
  const offerRef = useRef<HTMLDivElement | null>(null);
  const restoreRef = useRef<HTMLInputElement | null>(null);
  const [exportOpts, setExportOpts] = useState<LibraryExportOptions>({
    unfinishedOnly: false,
    // Off by default: this file is made for someone else to read.
    includeNotes: false,
  });
  const [pendingRestore, setPendingRestore] = useState<PendingRestore | null>(null);
  /** The recovery file of the last restore this page applied, for its Undo button. */
  const [lastRecovery, setLastRecovery] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    try {
      const [s, cfg] = await Promise.all([api.syncStatus(), api.settings()]);
      setStatus(s);
      setSettings(cfg);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  // Enrichment is a long server-side run that outlives the page, so what drives
  // the poll is the server saying it's running — not the click that started it.
  // Started from another tab, or reloaded halfway through, this picks it up on
  // the first status response either way. It used to hang off the buttons, and
  // a reload mid-run left the progress bar frozen on one snapshot.
  const running = status?.enrichment.running ?? false;
  useEffect(() => {
    if (!running) return;
    const id = setInterval(() => void refresh(), 2000);
    return () => clearInterval(id);
  }, [running, refresh]);

  /** Returns the result, or undefined if the call failed. */
  async function run<T>(
    name: string,
    fn: () => Promise<T>,
    successMsg: (r: T) => string,
  ): Promise<T | undefined> {
    setBusy(name);
    setError(null);
    setMessage(null);
    // Merges belong to the action that caused them. Left up, the list reads as
    // if the next thing you clicked had done it.
    setMerged([]);
    try {
      const r = await fn();
      setMessage(successMsg(r));
      await refresh();
      return r;
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      return undefined;
    } finally {
      setBusy(null);
    }
  }

  /** A sync that brought in new games offers to enrich them, rather than
   *  leaving the user to find the button on their own. */
  async function runSync(name: string, fn: () => Promise<SyncResult>, label: string) {
    const r = await run(name, fn, (r) => {
      const parts = [`${label}: fetched ${r.fetched} games, ${r.added} new.`];
      // The promotion sweep is library-wide, so it's reported as its own fact
      // rather than folded into this sync's tally.
      if (r.promoted > 0) {
        parts.push(
          `${r.promoted} game${r.promoted === 1 ? "" : "s"} marked as playing based on playtime.`,
        );
      }
      return parts.join(" ");
    });
    if (r && r.added > 0) setJustAdded(r.added);
    setMerged(r?.merged ?? []);
  }

  /**
   * Picking a file only previews it. A restore overwrites what you wrote, so
   * you see exactly what it would change before anything does.
   */
  async function previewRestore(file: File | undefined) {
    if (!file) return;
    const text = await file.text();
    setPendingRestore(null);
    const preview = await run(
      "preview",
      () => api.previewRestore(text),
      (p) => {
        if (hasChanges(p)) {
          return `${file.name} would change ${countChanges(p.games.length, p.presets?.length, removedChanges(p), activityChanges(p), !!p.activitySince)} — check the list under Backup, then apply it.`;
        }
        // Nothing to change because nothing matched is the opposite of
        // "already matches": it's what restoring before a first sync looks like.
        if (p.notFound.length) {
          return `${file.name} has nothing to restore yet. ${describeMissing(p.notFound)}`;
        }
        return `${file.name} matches your library already — nothing to restore.`;
      },
    );
    if (preview && hasChanges(preview)) setPendingRestore({ fileName: file.name, text, preview });
    // Clearing the input means picking the same file again re-runs it, which is
    // what you want after fixing a sync and retrying.
    if (restoreRef.current) restoreRef.current.value = "";
  }

  async function applyRestore() {
    if (!pendingRestore) return;
    const r = await run(
      "restore",
      async () => {
        try {
          return await api.restoreBackup(pendingRestore.text, pendingRestore.preview.fingerprint);
        } catch (err) {
          // The library changed since the preview. Nothing was written; show
          // the changes as they stand now and let the user decide again.
          if (err instanceof ApiError && err.status === 409) {
            const fresh = (err.body as { preview?: RestorePreview }).preview;
            if (fresh) setPendingRestore({ ...pendingRestore, preview: fresh });
          }
          throw err;
        }
      },
      summarizeRestore,
    );
    if (!r) return;
    setPendingRestore(null);
    setLastRecovery(r.recoveryFile);
  }

  async function undoRestore() {
    if (!lastRecovery) return;
    const file = lastRecovery;
    const r = await run(
      "undo",
      () => api.undoRestore(file),
      (r) =>
        [
          `Restore undone — put back ${countChanges(r.restored, r.presetsRestored, r.shelfRemoved, r.activity, !!r.activitySince)} as they were.`,
          ...(r.conflicts.length || r.presetConflicts?.length
            ? [describeConflicts(r.conflicts, r.presetConflicts)]
            : []),
        ].join(" "),
    );
    if (r) setLastRecovery(null);
  }

  async function copyForAi() {
    await run(
      "copy",
      async () => {
        // Missing outside a secure context; the app is served from localhost,
        // which counts, but a LAN address wouldn't.
        if (!navigator.clipboard) {
          throw new Error("This browser won't allow copying here — use Save as Markdown instead.");
        }
        const markdown = api.libraryMarkdown(exportOpts);
        // Safari only allows a clipboard write that starts during the click,
        // and the export is a fetch away. So the write starts now, with a
        // promise for the text, rather than after the fetch resolves. `run`
        // calls this synchronously from the click handler, and nothing above
        // awaits, so this line still runs inside the gesture.
        if (typeof ClipboardItem !== "undefined" && navigator.clipboard.write) {
          const blob = markdown.then((text) => new Blob([text], { type: "text/plain" }));
          const write = navigator.clipboard.write([new ClipboardItem({ "text/plain": blob })]);
          // Both are awaited together: a denied write can reject before the
          // clipboard ever reads the blob, and a failed export after that would
          // otherwise be a rejection nothing is listening for.
          await Promise.all([write, blob]);
        } else {
          // Browsers without ClipboardItem don't tie the write to the gesture.
          await navigator.clipboard.writeText(await markdown);
        }
      },
      () => "Library copied — paste it into an AI chat and ask what to play next.",
    );
  }

  async function saveSettings() {
    const patch: Partial<Record<keyof SettingsMap, string>> = {};
    for (const [key, value] of Object.entries(drafts)) {
      if (value.trim()) patch[key as keyof SettingsMap] = value.trim();
    }
    if (!Object.keys(patch).length) return;
    await run(
      "settings",
      () => api.saveSettings(patch),
      () => "Settings saved.",
    );
    setDrafts({});
  }

  async function clearSetting(key: keyof SettingsMap) {
    await run(
      "settings",
      () => api.saveSettings({ [key]: null }),
      () => "Setting cleared.",
    );
  }

  const enrich = status?.enrichment;
  const lib = status?.library;
  const pending = lib?.enrich_pending ?? 0;
  const offerEnrich = justAdded != null && pending > 0 && !enrich?.running;

  // The sync buttons are scattered down a long page, so the offer renders well
  // above wherever the user just clicked. Bring it to them.
  useEffect(() => {
    if (offerEnrich) offerRef.current?.scrollIntoView({ behavior: "smooth", block: "center" });
  }, [offerEnrich]);

  return (
    <>
      {message && <div className="notice">{message}</div>}
      {error && <div className="notice error">{error}</div>}

      {/* Matching on title is how a game owned on two stores becomes one row,
          and it is also the only way two different games can be combined by
          mistake. Same event either way, so it is reported rather than judged. */}
      {merged.length > 0 && (
        <div className="notice">
          <p style={{ margin: "0 0 8px" }}>
            Folded {merged.length} title{merged.length === 1 ? "" : "s"} into entries you already
            had. That is what you want for a game you own twice — if two of these are actually
            different games, mark one hidden or rename it in the source list.
          </p>
          <ul className="merge-list">
            {merged.map((m) => (
              <li key={`${m.title}-${m.into}`}>
                {m.title} → {m.into} <span className="hint">(was {STORE_LABEL[m.store]})</span>
              </li>
            ))}
          </ul>
          <button className="btn secondary" onClick={() => setMerged([])}>
            Dismiss
          </button>
        </div>
      )}

      {offerEnrich && (
        <div className="notice" ref={offerRef}>
          <p style={{ margin: "0 0 10px" }}>
            Added {justAdded} game{justAdded === 1 ? "" : "s"}. {pending} game
            {pending === 1 ? " has" : "s have"} no ratings, lengths or difficulty yet, and the
            recommendations lean on all three.
          </p>
          <div className="row" style={{ margin: 0 }}>
            <button
              className="btn"
              disabled={busy !== null}
              onClick={() => {
                setJustAdded(null);
                void run("enrich", api.startEnrich, () => "Enrichment started.");
              }}
            >
              Enrich {pending} game{pending === 1 ? "" : "s"} now
            </button>
            <button className="btn secondary" onClick={() => setJustAdded(null)}>
              Later
            </button>
          </div>
        </div>
      )}

      <div className="settings-card">
        <h3>Library</h3>
        {lib && (
          <p className="hint">
            {lib.total - (lib.shelf ?? 0)} games total — {lib.steam} on Steam, {lib.epic} on Epic
            {lib.other > 0 && `, ${lib.other} elsewhere`}
            {lib.shelf > 0 && `, plus ${lib.shelf} on the borrowed shelf`}. {lib.enriched} enriched
            {lib.enrich_failed > 0 && (
              <span className="status-warn">, {lib.enrich_failed} failed</span>
            )}
            .
          </p>
        )}
        {status?.config.demo && (
          <p className="hint status-warn">
            Demo mode is on (DEMO=1) — the library is seeded with sample games.
          </p>
        )}
      </div>

      <RecapSettings />

      <div className="settings-card">
        <h3>API keys</h3>
        <p className="hint">
          Stored locally in the app's database — no restart needed. A value from <code>.env</code>{" "}
          is used as a fallback when a field is unset here.
        </p>
        {SETTING_FIELDS.map(({ key, label, help, secret }) => {
          const info = settings?.[key];
          const shown = !secret || revealed[key];
          return (
            <div className="row" key={key}>
              <label style={{ display: "flex", alignItems: "center", gap: 8, flex: 1 }}>
                <span style={{ minWidth: 110, fontSize: 13 }}>{label}</span>
                <input
                  type={shown ? "text" : "password"}
                  style={{ flex: 1 }}
                  // A key isn't a word and isn't worth offering back later.
                  autoComplete="off"
                  spellCheck={false}
                  placeholder={
                    info?.configured
                      ? `configured (${info.preview}${info.source === "env" ? ", from .env" : ""})`
                      : help
                  }
                  value={drafts[key] ?? ""}
                  onChange={(e) => setDrafts((d) => ({ ...d, [key]: e.target.value }))}
                />
              </label>
              {/* Outside the label on purpose: inside it, clicking the toggle
                  would also focus the input it's covering. Both this and Clear
                  name their own field — three buttons all called "Clear" is a
                  screen reader being told nothing. */}
              {secret ? (
                <button
                  className="btn secondary reveal-toggle"
                  aria-label={`${shown ? "Hide" : "Show"} ${label}`}
                  onClick={() => setRevealed((r) => ({ ...r, [key]: !r[key] }))}
                >
                  {shown ? "Hide" : "Show"}
                </button>
              ) : (
                // Holds the toggle's column open so this row's input ends where
                // the other two do. Decorative, hence hidden from the tree.
                <span className="reveal-toggle" aria-hidden="true" />
              )}
              {info?.source === "settings" && (
                <button
                  className="btn secondary"
                  aria-label={`Clear ${label}`}
                  disabled={busy !== null}
                  onClick={() => void clearSetting(key)}
                >
                  Clear
                </button>
              )}
            </div>
          );
        })}
        <div className="row">
          <button
            className="btn"
            disabled={busy !== null || !Object.values(drafts).some((v) => v.trim())}
            onClick={() => void saveSettings()}
          >
            {busy === "settings" ? "Saving…" : "Save settings"}
          </button>
        </div>
      </div>

      <div className="settings-card">
        <h3>Steam</h3>
        <p className="hint">
          {status?.config.steamConfigured ? (
            <span className="status-ok">API key and SteamID configured.</span>
          ) : (
            <span className="status-warn">
              Enter your Steam API key and SteamID64 under API keys above — get a key at{" "}
              <a href="https://steamcommunity.com/dev/apikey" target="_blank" rel="noreferrer">
                steamcommunity.com/dev/apikey
              </a>
              .
            </span>
          )}
        </p>
        <div className="row">
          <button
            className="btn"
            disabled={busy !== null || !status?.config.steamConfigured}
            onClick={() => void runSync("steam", api.syncSteam, "Steam")}
          >
            {busy === "steam" ? "Syncing…" : "Sync Steam library"}
          </button>
        </div>
      </div>

      <div className="settings-card">
        <h3>Epic Games</h3>
        <p className="hint">
          Uses the{" "}
          <a href="https://github.com/derrod/legendary" target="_blank" rel="noreferrer">
            legendary
          </a>{" "}
          CLI (<code>pip install legendary-gl</code>, then <code>legendary auth</code>). If you
          don't want to install it, paste your game titles below instead, one per line.
        </p>
        <div className="row">
          <button
            className="btn"
            disabled={busy !== null}
            onClick={() => void runSync("epic", api.syncEpic, "Epic")}
          >
            {busy === "epic" ? "Syncing…" : "Sync via legendary"}
          </button>
        </div>
        <div className="row">
          <textarea
            rows={5}
            aria-label="Epic game titles, one per line"
            placeholder={"Alan Wake 2\nControl\nOuter Wilds"}
            value={manualText}
            onChange={(e) => setManualText(e.target.value)}
          />
        </div>
        <div className="row">
          <button
            className="btn secondary"
            disabled={busy !== null || !manualText.trim()}
            onClick={() =>
              void runSync("epic-manual", () => api.syncEpicManual(manualText), "Epic paste")
            }
          >
            Import pasted titles
          </button>
        </div>
      </div>

      <div className="settings-card">
        <h3>Other stores</h3>
        <p className="hint">
          GOG, itch.io, Humble, physical — paste titles one per line, or CSV with a{" "}
          <code>title</code> column (and optional <code>playtime_hours</code>). Games you already
          own on Steam/Epic are matched by title and not duplicated.
        </p>
        <div className="row">
          <select
            aria-label="Store to import into"
            value={importStore}
            onChange={(e) => setImportStore(e.target.value)}
          >
            <option value="gog">GOG</option>
            <option value="itch">itch.io</option>
            <option value="other">Other</option>
          </select>
        </div>
        <div className="row">
          <textarea
            rows={5}
            aria-label="Titles to import, one per line or CSV"
            placeholder={
              "The Witcher 3\nDisco Elysium\n\nor:\ntitle,playtime_hours\nCyberpunk 2077,42"
            }
            value={importText}
            onChange={(e) => setImportText(e.target.value)}
          />
        </div>
        <div className="row">
          <button
            className="btn secondary"
            disabled={busy !== null || !importText.trim()}
            onClick={() =>
              void runSync("import", () => api.syncImport(importStore, importText), "Import")
            }
          >
            Import titles
          </button>
        </div>
      </div>

      <ShelfPanel
        igdbConfigured={!!status?.config.igdbConfigured}
        onAdded={(n) => {
          setJustAdded(n);
          void refresh();
        }}
      />

      <div className="settings-card">
        <h3>Export library</h3>
        <p className="hint">
          For the Friends tab, share only visible game titles, stores, game IDs, release years and
          play modes. This download always omits personal fields and ignores the options below.
        </p>
        <a className="btn secondary" href={api.friendsDownload} download>
          Save Friends JSON
        </a>
        <p className="hint">
          Every game you own, with its status, playtime, length, ratings, genres and tags — for
          comparing with a friend in a spreadsheet, or pasting into an AI chat to ask what to play
          next. Hidden games are left out. This is for reading elsewhere; it can't be restored, and
          Restore refuses it — use Backup below for that.
        </p>
        <div className="row">
          <label className="check">
            <input
              type="checkbox"
              checked={exportOpts.unfinishedOnly}
              onChange={(e) => setExportOpts({ ...exportOpts, unfinishedOnly: e.target.checked })}
            />
            Only games I haven't finished or dropped
          </label>
          <label className="check">
            <input
              type="checkbox"
              checked={exportOpts.includeNotes}
              onChange={(e) => setExportOpts({ ...exportOpts, includeNotes: e.target.checked })}
            />
            Include my notes
          </label>
        </div>
        <div className="row">
          <button className="btn" disabled={busy !== null} onClick={() => void copyForAi()}>
            {busy === "copy" ? "Copying…" : "Copy for AI"}
          </button>
          <a className="btn secondary" href={api.libraryExportUrl("md", exportOpts)} download>
            Save as Markdown
          </a>
          <a className="btn secondary" href={api.libraryExportUrl("csv", exportOpts)} download>
            Save as CSV
          </a>
        </div>
        <p className="hint">
          Tags are trimmed to eight a game in the AI version, co-op and multiplayer first, to keep
          it short; the CSV has all of them. Notes stay out unless you tick the box.
        </p>
      </div>

      <div className="settings-card">
        <h3>Backup</h3>
        <p className="hint">
          Your statuses, ratings, notes, shortlist, finish dates, hidden games and difficulty
          overrides — the only things here that a re-sync can't rebuild. Games with nothing on them
          are left out, since re-syncing brings those back as they were. JSON round-trips exactly;
          CSV is the same data for a spreadsheet.
        </p>
        {status?.activity?.since && (
          <p className="hint">
            Activity history is recording, since{" "}
            {new Date(status.activity.since).toLocaleDateString()} ({status.activity.entries} entr
            {status.activity.entries === 1 ? "y" : "ies"} so far): playtime between syncs, and
            status and progress changes. It's in JSON backups only; CSV has nowhere to put it.
          </p>
        )}
        <div className="row">
          <a className="btn" href={api.exportUrl("json")} download>
            Download JSON
          </a>
          <a className="btn secondary" href={api.exportUrl("csv")} download>
            Download CSV
          </a>
        </div>
        <div className="row">
          <label style={{ display: "flex", alignItems: "center", gap: 8, flex: 1 }}>
            <span style={{ minWidth: 110, fontSize: 13 }}>Restore</span>
            <input
              type="file"
              accept=".json,.csv,application/json,text/csv"
              disabled={busy !== null}
              ref={restoreRef}
              style={{ flex: 1 }}
              onChange={(e) => void previewRestore(e.target.files?.[0])}
            />
          </label>
        </div>
        {pendingRestore && (
          <RestorePreviewPanel
            pending={pendingRestore}
            busy={busy !== null}
            onApply={() => void applyRestore()}
            onCancel={() => setPendingRestore(null)}
          />
        )}
        {lastRecovery && !pendingRestore && (
          <div className="row">
            <button
              className="btn secondary"
              disabled={busy !== null}
              onClick={() => void undoRestore()}
            >
              {busy === "undo" ? "Undoing…" : "Undo last restore"}
            </button>
          </div>
        )}
        <p className="hint">
          A restore only fills in games you already have, so sync first if you're starting from an
          empty library. Anything the file doesn't have a value for is left alone. You'll see what
          it would change before it changes anything, and the games it changes are saved as they
          were in data/backups first, so a restore can be undone.
        </p>
      </div>

      <div className="settings-card">
        <h3>Enrichment</h3>
        <p className="hint">
          Fills in ratings, genres and tags from IGDB, Metacritic and review scores from Steam (for
          Epic and pasted games too, wherever IGDB can link them to Steam), HowLongToBeat lengths,
          and estimated difficulty for every synced game. Rate-limited to be polite — a large
          library takes a while, and you can close the tab and come back.{" "}
          {status && !status.config.igdbConfigured && !status.config.rawgConfigured && (
            <span className="status-warn">
              No IGDB credentials set (free — create an app at{" "}
              <a href="https://dev.twitch.tv/console/apps" target="_blank" rel="noreferrer">
                dev.twitch.tv/console
              </a>
              , then enter its Client ID and Secret under API keys above). Steam games still get
              Steam's data, but games stay unenriched so they can be completed once you add them.
            </span>
          )}
          {status && !status.config.igdbConfigured && status.config.rawgConfigured && (
            <span className="status-warn">
              Only the RAWG backup is set up, and RAWG is often down — add IGDB credentials under
              API keys above for dependable ratings.
            </span>
          )}
        </p>
        <div className="row">
          <button
            className="btn"
            disabled={busy !== null || enrich?.running}
            onClick={() => {
              void run("enrich", api.startEnrich, () => "Enrichment started.");
            }}
          >
            {enrich?.running ? "Enriching…" : "Start enrichment"}
          </button>
          {lib && lib.enrich_failed > 0 && (
            <button
              className="btn secondary"
              disabled={busy !== null || enrich?.running}
              onClick={() => {
                void run(
                  "retry",
                  api.retryFailedEnrich,
                  (r: { requeued: number }) => `Requeued ${r.requeued} failed games.`,
                );
              }}
            >
              Retry {lib.enrich_failed} failed
            </button>
          )}
          {lib && lib.enriched > 0 && (
            <button
              className="btn secondary"
              title="Re-fetch ratings, lengths and review scores for every game"
              disabled={busy !== null || enrich?.running}
              onClick={() => {
                void run(
                  "refresh",
                  api.refreshEnrich,
                  (r: { requeued: number }) => `Refreshing data for ${r.requeued} games.`,
                );
              }}
            >
              Refresh game data
            </button>
          )}
          {lib && lib.missing_length > 0 && !enrich?.running && (
            <button
              className="btn secondary"
              title="Ask HowLongToBeat again about games with no length, and nothing else"
              disabled={busy !== null}
              onClick={() => {
                void run("lengths", api.retryLengths, (r) =>
                  r.started
                    ? `Looking up lengths for ${r.total} game${r.total === 1 ? "" : "s"}.`
                    : "Nothing to look up.",
                );
              }}
            >
              Retry {lib.missing_length} missing length{lib.missing_length === 1 ? "" : "s"}
            </button>
          )}
          {enrich?.running && (
            <button
              className="btn secondary"
              disabled={busy !== null || enrich.cancelling}
              onClick={() => {
                void run("cancel", api.cancelEnrich, () => "Stopping enrichment.");
              }}
            >
              Stop enrichment
            </button>
          )}
        </div>
        {status?.interrupted && !enrich?.running && (
          <p className="hint status-warn">
            An enrichment run was interrupted — the server restarted while it was working. Nothing
            was lost: {pending} game{pending === 1 ? "" : "s"} still pending, and starting again
            picks up where it stopped.
          </p>
        )}
        {!enrich?.running && status?.lastRun && (
          <p className="hint">{describeLastRun(status.lastRun, pending)}</p>
        )}
        {enrich?.running && (
          <>
            <p className="hint">
              {enrich.cancelling && <>Stopping after the games in progress — </>}
              {enrich.kind === "lengths" && <>Looking up lengths: </>}
              {enrich.done + enrich.failed} / {enrich.total}
              {enrich.current && <> — currently: {enrich.current}</>}
              {/* The estimate is for the whole queue, which a stop has just abandoned. */}
              {enrich.etaSeconds != null && !enrich.cancelling && (
                <> — about {formatEta(enrich.etaSeconds)} left</>
              )}
            </p>
            <div className="progress-bar">
              <div
                style={{
                  width: `${((enrich.done + enrich.failed) / Math.max(1, enrich.total)) * 100}%`,
                }}
              />
            </div>
          </>
        )}
        {enrich?.igdbUnavailable && (
          <p className="hint status-warn">
            IGDB keeps returning errors — check the Client ID and Client Secret (a regenerated
            secret replaces the old one). Games are left pending so a later run picks them up
            {status?.config.rawgConfigured ? ", and RAWG is filling in where it can" : ""}.
          </p>
        )}
        {enrich?.rawgUnavailable && (
          <p className="hint status-warn">
            RAWG (the backup source) keeps returning errors — it's often down, or the key may have
            expired or hit its quota.{" "}
            {status?.config.igdbConfigured
              ? "IGDB is unaffected; RAWG is only skipped for games IGDB couldn't find."
              : "Ratings are being skipped, and the games are left pending so a later run picks them up."}
          </p>
        )}
        {enrich?.hltbUnavailable && (
          <p className="hint status-warn">
            HowLongToBeat lookups keep failing, so game lengths are being skipped for the rest of
            this run
            {enrich.hltbError ? <> (last error: {enrich.hltbError})</> : null}.{" "}
            {/rate limited|429/.test(enrich.hltbError ?? "")
              ? "HowLongToBeat is limiting how fast it can be searched — wait a minute, then run "
              : "HowLongToBeat has no official API, so a change to its site can break this. Run "}
            <strong>Retry missing lengths</strong> later to fill them in without redoing everything
            else.
          </p>
        )}
        {enrich?.lastError && <p className="hint status-warn">Last error: {enrich.lastError}</p>}
      </div>
    </>
  );
}

function RestorePreviewPanel({
  pending,
  busy,
  onApply,
  onCancel,
}: {
  pending: PendingRestore;
  busy: boolean;
  onApply: () => void;
  onCancel: () => void;
}) {
  const { games, unchanged, notFound, conflicts, kind } = pending.preview;
  const presets = pending.preview.presets ?? [];
  const presetConflicts = pending.preview.presetConflicts ?? [];
  const removed = [
    ...(pending.preview.shelfRemoved?.add ?? []).map((e) => ({ ...e, back: false })),
    ...(pending.preview.shelfRemoved?.drop ?? []).map((e) => ({ ...e, back: true })),
  ];
  const since = pending.preview.activitySince;
  const hidden = games.length - PREVIEW_GAMES_SHOWN;
  const hiddenRemoved = removed.length - PREVIEW_GAMES_SHOWN;
  return (
    <div className="restore-preview" role="region" aria-label="Restore preview">
      <p>
        <strong>{pending.fileName}</strong> would change{" "}
        {countChanges(
          games.length,
          presets.length,
          removed.length,
          activityChanges(pending.preview),
          !!pending.preview.activitySince,
        )}
        {unchanged > 0 && `; ${unchanged} already match`}
        {notFound.length > 0 && `; ${notFound.length} aren't in your library`}.
        {kind === "whatgamesnext-recovery" &&
          " This is a recovery file: it undoes the restore it was saved by, and leaves alone anything you've changed since."}
      </p>
      <ul>
        {games.slice(0, PREVIEW_GAMES_SHOWN).map((g) => (
          <li key={g.id}>
            <strong>{g.title}</strong>:{" "}
            {g.changes
              .map(
                (c) =>
                  `${FIELD_LABEL[c.field]} ${formatRestoreValue(c.field, c.from)} → ${formatRestoreValue(c.field, c.to)}`,
              )
              .join("; ")}
          </li>
        ))}
        {hidden > 0 && <li>…and {hidden} more.</li>}
        {presets.map((p) => (
          <li key={`preset-${p.name}`}>
            <strong>Preset {p.name}</strong>:{" "}
            {p.from == null ? "added" : p.to == null ? "removed" : "replaced"}
          </li>
        ))}
        {removed.slice(0, PREVIEW_GAMES_SHOWN).map((e) => (
          <li key={`removed-${e.platform}-${e.title}`}>
            <strong>{e.title}</strong> ({PLATFORM_LABEL[e.platform]}):{" "}
            {e.back
              ? "taken off the removed-from-shelf list, so a paste can add it again"
              : "added to the removed-from-shelf list, so a paste won't bring it back"}
          </li>
        ))}
        {hiddenRemoved > 0 && <li>…and {hiddenRemoved} more removed-from-shelf entries.</li>}
        {since && (
          <li>
            <strong>History starts</strong>: {since.from ? shortDate(since.from, true) : "not set"}{" "}
            → {shortDate(since.to, true)}
          </li>
        )}
      </ul>
      {notFound.length > 0 && <p className="restore-missing">{describeMissing(notFound)}</p>}
      {(conflicts.length > 0 || presetConflicts.length > 0) && (
        <p className="restore-missing">{describeConflicts(conflicts, presetConflicts)}</p>
      )}
      <div className="row">
        <button className="btn" disabled={busy} onClick={onApply}>
          Apply restore
        </button>
        <button className="btn secondary" disabled={busy} onClick={onCancel}>
          Cancel
        </button>
      </div>
    </div>
  );
}
