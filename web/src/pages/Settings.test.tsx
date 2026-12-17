import { describe, expect, it, vi, beforeEach } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import Settings from "./Settings";
import { api, ApiError, type RestorePreview, type SyncStatus } from "../api";

vi.mock("../api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../api")>();
  return {
    ...actual,
    api: {
      ...actual.api,
      syncStatus: vi.fn(),
      settings: vi.fn(),
      syncSteam: vi.fn(),
      startEnrich: vi.fn(),
      cancelEnrich: vi.fn(),
      retryLengths: vi.fn(),
      previewRestore: vi.fn(),
      restoreBackup: vi.fn(),
      undoRestore: vi.fn(),
      libraryMarkdown: vi.fn(),
      // The Borrowed shelf panel loads its own summary; an empty shelf here.
      shelf: vi.fn(async () => ({ borrowable: 0, borrowed: 0, removed: 0, removedGames: [] })),
    },
  };
});

const syncStatus = vi.mocked(api.syncStatus);
const syncSteam = vi.mocked(api.syncSteam);
const startEnrich = vi.mocked(api.startEnrich);
const cancelEnrich = vi.mocked(api.cancelEnrich);
const retryLengths = vi.mocked(api.retryLengths);
const previewRestore = vi.mocked(api.previewRestore);
const restoreBackup = vi.mocked(api.restoreBackup);
const undoRestore = vi.mocked(api.undoRestore);

/** A preview in which `n` games would change. */
function preview(n = 1, extra: Partial<RestorePreview> = {}): RestorePreview {
  return {
    kind: "whatgamesnext-backup",
    games: Array.from({ length: n }, (_, i) => ({
      id: i + 1,
      title: i === 0 ? "Hades" : `Game ${i + 1}`,
      changes: [{ field: "personal_rating" as const, from: 6, to: 9 }],
    })),
    unchanged: 0,
    notFound: [],
    conflicts: [],
    fingerprint: "fp-1",
    ...extra,
  };
}

const RECOVERY = "before-restore-2026-12-13T10-00-00-000Z.json";

function status(
  overrides: Partial<SyncStatus["library"]> = {},
  rest: Partial<Omit<SyncStatus, "library" | "config" | "enrichment">> & {
    config?: Partial<SyncStatus["config"]>;
    enrichment?: Partial<SyncStatus["enrichment"]>;
  } = {},
): SyncStatus {
  return {
    library: {
      total: 10,
      steam: 10,
      epic: 0,
      other: 0,
      shelf: 0,
      enriched: 0,
      enrich_failed: 0,
      enrich_pending: 10,
      missing_length: 0,
      ...overrides,
    },
    enrichment: {
      running: false,
      kind: "full",
      cancelling: false,
      lengthsFound: 0,
      total: 0,
      done: 0,
      failed: 0,
      current: null,
      lastError: null,
      hltbUnavailable: false,
      hltbError: null,
      igdbUnavailable: false,
      rawgUnavailable: false,
      etaSeconds: null,
      ...rest.enrichment,
    },
    lastRun: rest.lastRun ?? null,
    interrupted: rest.interrupted ?? null,
    config: {
      steamConfigured: true,
      igdbConfigured: true,
      rawgConfigured: true,
      demo: false,
      ...rest.config,
    },
  };
}

beforeEach(() => {
  vi.mocked(api.settings).mockReset();
  syncStatus.mockReset();
  syncSteam.mockReset();
  startEnrich.mockReset();
  previewRestore.mockReset();
  restoreBackup.mockReset();
  undoRestore.mockReset();
  syncStatus.mockResolvedValue(status());
  vi.mocked(api.settings).mockResolvedValue({
    steam_api_key: { configured: true, source: "settings", preview: "…1234" },
    steam_id: { configured: true, source: "settings", preview: "…5678" },
    igdb_client_id: { configured: true, source: "settings", preview: "…abcd" },
    igdb_client_secret: { configured: true, source: "settings", preview: "…efgh" },
    rawg_api_key: { configured: true, source: "settings", preview: "…9012" },
  });
  syncSteam.mockResolvedValue({
    source: "steam",
    fetched: 100,
    added: 87,
    updated: 13,
    promoted: 0,
    merged: [],
  });
  startEnrich.mockResolvedValue({ started: true });
  cancelEnrich.mockReset();
  retryLengths.mockReset();
  cancelEnrich.mockResolvedValue({ cancelling: true });
  retryLengths.mockResolvedValue({ started: true, total: 3 });
});

describe("Settings — API keys", () => {
  it("masks the API keys until you ask to see them", async () => {
    const user = userEvent.setup();
    render(<Settings />);
    await screen.findByText(/10 games total/);

    const field = screen.getByLabelText("Steam API key");
    expect(field).toHaveAttribute("type", "password");

    await user.click(screen.getByRole("button", { name: "Show Steam API key" }));
    expect(field).toHaveAttribute("type", "text");
    // The button says what it will do next, so it can't be a dead end.
    await user.click(screen.getByRole("button", { name: "Hide Steam API key" }));
    expect(field).toHaveAttribute("type", "password");
  });

  it("reveals one key without revealing the other", async () => {
    const user = userEvent.setup();
    render(<Settings />);
    await screen.findByText(/10 games total/);

    await user.click(screen.getByRole("button", { name: "Show RAWG API key" }));
    expect(screen.getByLabelText("RAWG API key")).toHaveAttribute("type", "text");
    expect(screen.getByLabelText("Steam API key")).toHaveAttribute("type", "password");
  });

  it("leaves the SteamID visible, since it isn't a secret", async () => {
    render(<Settings />);
    await screen.findByText(/10 games total/);

    expect(screen.getByLabelText("SteamID64")).toHaveAttribute("type", "text");
    expect(screen.queryByRole("button", { name: /Show SteamID64/ })).not.toBeInTheDocument();
  });

  it("names the field each Clear button clears", async () => {
    render(<Settings />);
    await screen.findByText(/10 games total/);

    // Three rows, three buttons reading "Clear". Without the field in the
    // accessible name they're indistinguishable to anyone not looking at them.
    expect(screen.getByRole("button", { name: "Clear Steam API key" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Clear SteamID64" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Clear RAWG API key" })).toBeInTheDocument();
  });
});

describe("Settings", () => {
  it("says activity is recording, since when, and that only JSON backups carry it", async () => {
    syncStatus.mockResolvedValue({
      ...status(),
      activity: { since: "2026-12-01T10:00:00.000Z", entries: 3 },
    });
    render(<Settings />);
    expect(await screen.findByText(/Activity history is recording/)).toHaveTextContent(
      `since ${new Date("2026-12-01T10:00:00.000Z").toLocaleDateString()} (3 entries so far)`,
    );
    expect(screen.getByText(/Activity history is recording/)).toHaveTextContent(
      "It's in JSON backups only",
    );
  });

  it("offers to enrich the games a sync just brought in", async () => {
    const user = userEvent.setup();
    render(<Settings />);
    await screen.findByText(/10 games total/);

    expect(screen.queryByRole("button", { name: /Enrich 10 games now/ })).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Sync Steam library" }));

    const offer = await screen.findByRole("button", { name: "Enrich 10 games now" });
    expect(screen.getByText(/Added 87 games/)).toBeInTheDocument();

    await user.click(offer);
    expect(startEnrich).toHaveBeenCalled();
    await waitFor(() =>
      expect(screen.queryByRole("button", { name: /Enrich 10 games now/ })).not.toBeInTheDocument(),
    );
  });

  it("takes 'Later' for an answer", async () => {
    const user = userEvent.setup();
    render(<Settings />);
    await screen.findByText(/10 games total/);

    await user.click(screen.getByRole("button", { name: "Sync Steam library" }));
    await screen.findByRole("button", { name: "Enrich 10 games now" });

    await user.click(screen.getByRole("button", { name: "Later" }));
    expect(screen.queryByRole("button", { name: /Enrich 10 games now/ })).not.toBeInTheDocument();
    expect(startEnrich).not.toHaveBeenCalled();
  });

  it("stays quiet when a sync added nothing new", async () => {
    const user = userEvent.setup();
    syncSteam.mockResolvedValue({
      source: "steam",
      fetched: 100,
      added: 0,
      updated: 100,
      promoted: 0,
      merged: [],
    });
    render(<Settings />);
    await screen.findByText(/10 games total/);

    await user.click(screen.getByRole("button", { name: "Sync Steam library" }));
    await screen.findByText(/fetched 100 games, 0 new/);
    expect(screen.queryByRole("button", { name: /Enrich/ })).not.toBeInTheDocument();
  });

  it("stays quiet when there is nothing left to enrich", async () => {
    const user = userEvent.setup();
    syncStatus.mockResolvedValue(status({ enriched: 10, enrich_pending: 0 }));
    render(<Settings />);
    await screen.findByText(/10 games total/);

    await user.click(screen.getByRole("button", { name: "Sync Steam library" }));
    await screen.findByText(/87 new/);
    expect(screen.queryByRole("button", { name: /Enrich .* now/ })).not.toBeInTheDocument();
  });

  it("shows how much longer a running enrichment has to go", async () => {
    syncStatus.mockResolvedValue(
      status(
        {},
        {
          enrichment: {
            running: true,
            total: 100,
            done: 40,
            failed: 0,
            current: "Hades",
            lastError: null,
            hltbUnavailable: false,
            hltbError: null,
            igdbUnavailable: false,
            rawgUnavailable: false,
            etaSeconds: 900,
          },
        },
      ),
    );
    render(<Settings />);
    expect(await screen.findByText(/currently: Hades/)).toBeInTheDocument();
    expect(screen.getByText(/about 15 min left/)).toBeInTheDocument();
  });

  it("keeps polling a run that was already going when the page loaded", async () => {
    vi.useFakeTimers();
    try {
      // No click starts this one — the run began before the page did, which is
      // what a reload mid-enrichment looks like.
      syncStatus.mockResolvedValue(
        status(
          {},
          {
            enrichment: {
              running: true,
              total: 100,
              done: 40,
              failed: 0,
              current: "Hades",
              lastError: null,
              hltbUnavailable: false,
              hltbError: null,
              igdbUnavailable: false,
              rawgUnavailable: false,
              etaSeconds: 900,
            },
          },
        ),
      );
      render(<Settings />);
      await vi.waitFor(() => expect(syncStatus).toHaveBeenCalledTimes(1));

      await vi.advanceTimersByTimeAsync(2000);
      expect(syncStatus).toHaveBeenCalledTimes(2);
      await vi.advanceTimersByTimeAsync(2000);
      expect(syncStatus).toHaveBeenCalledTimes(3);
    } finally {
      vi.useRealTimers();
    }
  });

  it("stops polling once the run finishes", async () => {
    vi.useFakeTimers();
    try {
      syncStatus.mockResolvedValue(
        status(
          {},
          {
            enrichment: {
              running: true,
              total: 100,
              done: 40,
              failed: 0,
              current: "Hades",
              lastError: null,
              hltbUnavailable: false,
              hltbError: null,
              igdbUnavailable: false,
              rawgUnavailable: false,
              etaSeconds: 900,
            },
          },
        ),
      );
      render(<Settings />);
      await vi.waitFor(() => expect(syncStatus).toHaveBeenCalledTimes(1));

      syncStatus.mockResolvedValue(status());
      await vi.advanceTimersByTimeAsync(2000);
      const settled = syncStatus.mock.calls.length;
      await vi.advanceTimersByTimeAsync(10000);
      expect(syncStatus).toHaveBeenCalledTimes(settled);
    } finally {
      vi.useRealTimers();
    }
  });

  it("warns when RAWG keeps failing, so a dead key isn't mistaken for a clean run", async () => {
    syncStatus.mockResolvedValue(
      status({}, { enrichment: { rawgUnavailable: true } as SyncStatus["enrichment"] }),
    );
    render(<Settings />);
    expect(
      await screen.findByText(/RAWG \(the backup source\) keeps returning errors/),
    ).toBeInTheDocument();
  });

  it("says why HowLongToBeat is failing, and that a rate limit just needs a wait", async () => {
    syncStatus.mockResolvedValue(
      status(
        {},
        {
          enrichment: {
            hltbUnavailable: true,
            hltbError: "HLTB search 429 — rate limited (too many searches a minute)",
          } as SyncStatus["enrichment"],
        },
      ),
    );
    render(<Settings />);
    const warning = await screen.findByText(/HowLongToBeat lookups keep failing/);
    expect(warning).toHaveTextContent(/last error: HLTB search 429/);
    expect(warning).toHaveTextContent(/wait a minute/);
  });

  it("points at a site change when HowLongToBeat fails some other way", async () => {
    syncStatus.mockResolvedValue(
      status(
        {},
        {
          enrichment: {
            hltbUnavailable: true,
            hltbError: "HLTB search init 403",
          } as SyncStatus["enrichment"],
        },
      ),
    );
    render(<Settings />);
    expect(await screen.findByText(/HowLongToBeat lookups keep failing/)).toHaveTextContent(
      /change to its site/,
    );
  });

  it("warns when IGDB keeps failing, and points at the credentials", async () => {
    syncStatus.mockResolvedValue(
      status({}, { enrichment: { igdbUnavailable: true } as SyncStatus["enrichment"] }),
    );
    render(<Settings />);
    expect(await screen.findByText(/IGDB keeps returning errors/)).toHaveTextContent(
      /RAWG is filling in/,
    );
  });

  it("says how to get IGDB credentials when no ratings source is set up", async () => {
    syncStatus.mockResolvedValue(
      status({}, { config: { igdbConfigured: false, rawgConfigured: false } }),
    );
    render(<Settings />);
    expect(await screen.findByText(/No IGDB credentials set/)).toBeInTheDocument();
  });

  it("nudges toward IGDB when only the RAWG backup is set up", async () => {
    syncStatus.mockResolvedValue(status({}, { config: { igdbConfigured: false } }));
    render(<Settings />);
    expect(await screen.findByText(/Only the RAWG backup is set up/)).toBeInTheDocument();
  });

  it("explains an interrupted run instead of just showing nothing", async () => {
    syncStatus.mockResolvedValue(
      status({}, { interrupted: { startedAt: new Date().toISOString(), total: 500 } }),
    );
    render(<Settings />);
    expect(await screen.findByText(/enrichment run was interrupted/)).toBeInTheDocument();
    expect(screen.getByText(/10 games still pending/)).toBeInTheDocument();
  });

  it("summarises the last completed run", async () => {
    syncStatus.mockResolvedValue(
      status(
        {},
        {
          lastRun: {
            finishedAt: new Date(Date.now() - 5 * 60_000).toISOString(),
            total: 50,
            done: 48,
            failed: 2,
          },
        },
      ),
    );
    render(<Settings />);
    expect(
      await screen.findByText(/48 games processed, 2 failed, finished 5 min ago/),
    ).toBeInTheDocument();
  });

  it("lets a running enrichment be stopped", async () => {
    const user = userEvent.setup();
    const running = { running: true, total: 100, done: 40 } as SyncStatus["enrichment"];
    syncStatus.mockResolvedValue(status({}, { enrichment: running }));
    render(<Settings />);

    syncStatus.mockResolvedValue(
      status({}, { enrichment: { ...running, cancelling: true } as SyncStatus["enrichment"] }),
    );
    await user.click(await screen.findByRole("button", { name: "Stop enrichment" }));
    expect(cancelEnrich).toHaveBeenCalled();
    expect(await screen.findByText(/Stopping after the games in progress/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Stop enrichment" })).toBeDisabled();
  });

  it("drops the time-left estimate while a run is stopping", async () => {
    syncStatus.mockResolvedValue(
      status(
        {},
        { enrichment: { running: true, cancelling: true, total: 22, done: 2, etaSeconds: 26 } },
      ),
    );
    render(<Settings />);
    expect(await screen.findByText(/Stopping after the games in progress/)).toBeInTheDocument();
    expect(screen.queryByText(/left$/)).not.toBeInTheDocument();
    expect(screen.queryByText(/26s/)).not.toBeInTheDocument();
  });

  it("says a stopped run stopped, and that the rest is still queued", async () => {
    syncStatus.mockResolvedValue(
      status(
        { enrich_pending: 60 },
        {
          lastRun: {
            finishedAt: new Date(Date.now() - 60_000).toISOString(),
            total: 100,
            done: 40,
            failed: 0,
            kind: "full",
            cancelled: true,
          },
        },
      ),
    );
    render(<Settings />);
    expect(await screen.findByText(/stopped after 40 of 100 games/)).toBeInTheDocument();
    expect(screen.getByText(/60 still pending/)).toBeInTheDocument();
  });

  it("offers to retry only the missing lengths", async () => {
    const user = userEvent.setup();
    syncStatus.mockResolvedValue(status({ enriched: 10, missing_length: 3 }));
    render(<Settings />);
    await user.click(await screen.findByRole("button", { name: "Retry 3 missing lengths" }));
    expect(retryLengths).toHaveBeenCalled();
    expect(await screen.findByText(/Looking up lengths for 3 games/)).toBeInTheDocument();
  });

  it("hides the lengths retry when nothing is missing one", async () => {
    syncStatus.mockResolvedValue(status({ enriched: 10, missing_length: 0 }));
    render(<Settings />);
    await screen.findByRole("button", { name: "Start enrichment" });
    expect(screen.queryByRole("button", { name: /missing lengths?/ })).not.toBeInTheDocument();
  });

  it("labels a lengths-only run as one, while it runs and afterwards", async () => {
    const lengthsRun = {
      running: true,
      kind: "lengths",
      total: 30,
      done: 10,
      lengthsFound: 7,
    } as SyncStatus["enrichment"];
    syncStatus.mockResolvedValue(status({}, { enrichment: lengthsRun }));
    const { unmount } = render(<Settings />);
    expect(await screen.findByText(/Looking up lengths: 10 \/ 30/)).toBeInTheDocument();
    unmount();

    syncStatus.mockResolvedValue(
      status(
        {},
        {
          lastRun: {
            finishedAt: new Date(Date.now() - 60_000).toISOString(),
            total: 30,
            done: 28,
            failed: 2,
            kind: "lengths",
            cancelled: false,
            lengthsFound: 12,
          },
        },
      ),
    );
    render(<Settings />);
    expect(
      await screen.findByText(/Last lengths retry: found 12 of 30, 2 failed/),
    ).toBeInTheDocument();
  });

  it("points a HowLongToBeat outage at the lengths retry, not a full refresh", async () => {
    syncStatus.mockResolvedValue(
      status(
        {},
        {
          enrichment: {
            hltbUnavailable: true,
            hltbError: "HLTB search 429",
          } as SyncStatus["enrichment"],
        },
      ),
    );
    render(<Settings />);
    const warning = await screen.findByText(/HowLongToBeat lookups keep failing/);
    expect(warning).toHaveTextContent(/Retry missing lengths/);
  });

  it("reports games promoted to playing in the sync message", async () => {
    const user = userEvent.setup();
    syncSteam.mockResolvedValue({
      source: "steam",
      fetched: 100,
      added: 87,
      updated: 13,
      promoted: 23,
      merged: [],
    });
    render(<Settings />);
    await screen.findByText(/10 games total/);

    await user.click(screen.getByRole("button", { name: "Sync Steam library" }));
    expect(
      await screen.findByText(/23 games marked as playing based on playtime/),
    ).toBeInTheDocument();
  });

  it("names the games a sync folded into entries you already had", async () => {
    const user = userEvent.setup();
    syncSteam.mockResolvedValue({
      source: "steam",
      fetched: 100,
      added: 0,
      updated: 100,
      promoted: 0,
      merged: [{ title: "Control", into: "Control", store: "epic" }],
    });
    render(<Settings />);
    await screen.findByText(/10 games total/);

    await user.click(screen.getByRole("button", { name: "Sync Steam library" }));
    // The count alone would say a merge happened without saying to what — the
    // whole point is being able to spot a wrong one.
    expect(await screen.findByText(/Control → Control/)).toBeInTheDocument();
    expect(screen.getByText(/Folded 1 title into entries you already had/)).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Dismiss" }));
    expect(screen.queryByText(/Control → Control/)).not.toBeInTheDocument();
  });

  it("drops the merge list when the next action starts", async () => {
    const user = userEvent.setup();
    syncSteam.mockResolvedValue({
      source: "steam",
      fetched: 100,
      added: 0,
      updated: 100,
      promoted: 0,
      merged: [{ title: "Control", into: "Control", store: "epic" }],
    });
    previewRestore.mockResolvedValue(preview());
    render(<Settings />);
    await screen.findByText(/10 games total/);

    await user.click(screen.getByRole("button", { name: "Sync Steam library" }));
    await screen.findByText(/Control → Control/);

    // Left up, the list reads as if the restore had done the merging.
    await user.upload(
      screen.getByLabelText("Restore"),
      new File(["{}"], "backup.json", { type: "application/json" }),
    );
    await screen.findByRole("region", { name: "Restore preview" });
    expect(screen.queryByText(/Control → Control/)).not.toBeInTheDocument();
  });
});

describe("restore", () => {
  async function pick(name = "backup.json", text = '{"version":1,"games":[]}') {
    const user = userEvent.setup();
    render(<Settings />);
    await screen.findByText(/10 games total/);
    await user.upload(
      screen.getByLabelText("Restore"),
      new File([text], name, { type: "application/json" }),
    );
    return user;
  }

  it("shows what a file would change before changing anything", async () => {
    previewRestore.mockResolvedValue(
      preview(1, {
        games: [
          {
            id: 1,
            title: "Hades",
            changes: [
              { field: "status", from: "playing", to: "finished" },
              { field: "notes", from: "my notes", to: "x".repeat(80) },
            ],
          },
        ],
        unchanged: 2,
        notFound: ["Celeste"],
      }),
    );

    await pick();

    expect(previewRestore).toHaveBeenCalledWith('{"version":1,"games":[]}');
    expect(restoreBackup).not.toHaveBeenCalled();
    const panel = await screen.findByRole("region", { name: "Restore preview" });
    expect(panel).toHaveTextContent(
      /would change 1 game; 2 already match; 1 aren't in your library/,
    );
    // Long notes are cut so one game stays one line.
    expect(panel).toHaveTextContent(
      `Hades: status playing → finished; notes “my notes” → “${"x".repeat(60)}…”`,
    );
  });

  it("applies only when asked, then offers to undo it", async () => {
    previewRestore.mockResolvedValue(preview(12));
    restoreBackup.mockResolvedValue({
      restored: 12,
      unchanged: 3,
      notFound: [],
      recoveryFile: RECOVERY,
      conflicts: [],
    });
    undoRestore.mockResolvedValue({
      restored: 12,
      unchanged: 0,
      notFound: [],
      recoveryFile: "x",
      conflicts: [],
    });

    const user = await pick();
    await user.click(await screen.findByRole("button", { name: "Apply restore" }));

    // The fingerprint ties the apply to the preview that was shown.
    expect(restoreBackup).toHaveBeenCalledWith('{"version":1,"games":[]}', "fp-1");
    expect(await screen.findByText(/Restored 12 games/)).toHaveTextContent(
      `3 already matched the backup. What they looked like before is saved in data/backups/${RECOVERY}.`,
    );
    expect(screen.queryByRole("region", { name: "Restore preview" })).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Undo last restore" }));
    expect(undoRestore).toHaveBeenCalledWith(RECOVERY);
    expect(await screen.findByText(/Restore undone — put back 12 games/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Undo last restore" })).not.toBeInTheDocument();
  });

  it("offers a backup whose only change is the removed-from-shelf list, and says what it adds", async () => {
    previewRestore.mockResolvedValue(
      preview(0, {
        shelfRemoved: { add: [{ title: "Wii Music", platform: "wii" }], drop: [] },
      }),
    );
    restoreBackup.mockResolvedValue({
      restored: 0,
      unchanged: 0,
      notFound: [],
      recoveryFile: RECOVERY,
      conflicts: [],
      presetsRestored: 0,
      shelfRemoved: 1,
    });

    const user = await pick();
    const panel = await screen.findByRole("region", { name: "Restore preview" });
    expect(panel).toHaveTextContent(/would change 1 removed-from-shelf entry\./);
    expect(panel).toHaveTextContent("Wii Music (Wii): added to the removed-from-shelf list");
    await user.click(screen.getByRole("button", { name: "Apply restore" }));
    expect(await screen.findByText(/Restored 1 removed-from-shelf entry\./)).toBeInTheDocument();
  });

  it("counts the activity entries a backup would add, and says it added them", async () => {
    previewRestore.mockResolvedValue(preview(0, { activity: { add: 2, drop: 0 } }));
    restoreBackup.mockResolvedValue({
      restored: 0,
      unchanged: 0,
      notFound: [],
      recoveryFile: RECOVERY,
      conflicts: [],
      activity: 2,
    });

    const user = await pick();
    const panel = await screen.findByRole("region", { name: "Restore preview" });
    expect(panel).toHaveTextContent(/would change 2 activity entries\./);
    await user.click(screen.getByRole("button", { name: "Apply restore" }));
    expect(await screen.findByText(/Restored 2 activity entries\./)).toBeInTheDocument();
  });

  it("applies a backup that only moves when history starts, showing the move", async () => {
    // A newer backup restored after an older one: every entry is already
    // here, and only its earlier recording start is new.
    const move = { from: "2026-12-01T00:00:00.000Z", to: "2025-02-01T00:00:00.000Z" };
    previewRestore.mockResolvedValue(
      preview(0, { activity: { add: 0, drop: 0 }, activitySince: move }),
    );
    restoreBackup.mockResolvedValue({
      restored: 0,
      unchanged: 3,
      notFound: [],
      recoveryFile: RECOVERY,
      conflicts: [],
      activity: 0,
      activitySince: move,
    });

    const user = await pick();
    const panel = await screen.findByRole("region", { name: "Restore preview" });
    expect(panel).toHaveTextContent(/would change when your history starts/);
    expect(panel).toHaveTextContent("History starts: 1 Dec 2026 → 1 Feb 2025");
    await user.click(screen.getByRole("button", { name: "Apply restore" }));
    expect(await screen.findByText(/Restored when your history starts\./)).toBeInTheDocument();
  });

  it("says which fields an undo left alone because you changed them since", async () => {
    previewRestore.mockResolvedValue(preview(1));
    restoreBackup.mockResolvedValue({
      restored: 1,
      unchanged: 0,
      notFound: [],
      recoveryFile: RECOVERY,
      conflicts: [],
    });
    undoRestore.mockResolvedValue({
      restored: 1,
      unchanged: 0,
      notFound: [],
      recoveryFile: "y",
      conflicts: [{ title: "Hades", fields: ["notes", "personal_rating"] }],
    });

    const user = await pick();
    await user.click(await screen.findByRole("button", { name: "Apply restore" }));
    await user.click(await screen.findByRole("button", { name: "Undo last restore" }));

    expect(
      await screen.findByText(
        "Restore undone — put back 1 game as they were. Left alone because you've changed them since the restore: Hades (notes, your rating).",
      ),
    ).toBeInTheDocument();
  });

  it("lists presets a backup would add, replace or (on undo) remove", async () => {
    const config = {
      mode: "play-next",
      timeMode: "play-for" as const,
      budget: 1,
      weights: { rating: 1, unplayed: 0.8, lengthFit: 0.6, recency: 0.3, taste: 0.7 },
      genre: "",
      tag: "",
      maxDifficulty: null,
      mood: null,
      platform: "" as const,
      includeShelf: false,
    };
    previewRestore.mockResolvedValue(
      preview(0, {
        presets: [
          { name: "Lunch", from: null, to: config },
          { name: "Friday", from: config, to: { ...config, mood: "story" } },
          { name: "Old", from: config, to: null },
        ],
      }),
    );
    restoreBackup.mockResolvedValue({
      restored: 0,
      unchanged: 0,
      notFound: [],
      recoveryFile: RECOVERY,
      conflicts: [],
      presetsRestored: 3,
      presetConflicts: [],
    });
    undoRestore.mockResolvedValue({
      restored: 0,
      unchanged: 0,
      notFound: [],
      recoveryFile: "z",
      conflicts: [],
      presetsRestored: 2,
      presetConflicts: ["Friday"],
    });

    // A backup that changes only presets still gets a preview to apply.
    const user = await pick();
    const panel = await screen.findByRole("region", { name: "Restore preview" });
    expect(panel).toHaveTextContent(/would change 3 presets\./);
    expect(panel).toHaveTextContent("Preset Lunch: added");
    expect(panel).toHaveTextContent("Preset Friday: replaced");
    expect(panel).toHaveTextContent("Preset Old: removed");

    await user.click(screen.getByRole("button", { name: "Apply restore" }));
    expect(await screen.findByText(/Restored 3 presets\./)).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Undo last restore" }));
    expect(
      await screen.findByText(
        "Restore undone — put back 2 presets as they were. Left alone because you've changed them since the restore: preset Friday.",
      ),
    ).toBeInTheDocument();
  });

  it("cancels without touching anything", async () => {
    previewRestore.mockResolvedValue(preview());
    const user = await pick();

    await user.click(await screen.findByRole("button", { name: "Cancel" }));

    expect(screen.queryByRole("region", { name: "Restore preview" })).not.toBeInTheDocument();
    expect(restoreBackup).not.toHaveBeenCalled();
  });

  it("says so when there's nothing to restore, and offers nothing to apply", async () => {
    previewRestore.mockResolvedValue(preview(0, { unchanged: 4 }));
    await pick("same.json");

    expect(await screen.findByText(/same.json matches your library already/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Apply restore" })).not.toBeInTheDocument();
  });

  it("doesn't call a file that matched nothing 'already matching'", async () => {
    // Restoring before the first sync: every game is missing, none would change.
    previewRestore.mockResolvedValue(preview(0, { notFound: ["Hades", "Celeste"] }));
    await pick("backup.json");

    expect(
      await screen.findByText(
        "backup.json has nothing to restore yet. Not in your library yet: Hades, Celeste — sync first, then restore again.",
      ),
    ).toBeInTheDocument();
    expect(screen.queryByText(/matches your library already/)).not.toBeInTheDocument();
  });

  it("lists missing games in the preview alongside the changes", async () => {
    previewRestore.mockResolvedValue(preview(1, { notFound: ["Celeste"] }));
    await pick();

    const panel = await screen.findByRole("region", { name: "Restore preview" });
    expect(panel).toHaveTextContent("Not in your library yet: Celeste — sync first");
  });

  it("shows the new changes instead of applying when the library changed since the preview", async () => {
    previewRestore.mockResolvedValue(preview(1));
    const fresh = preview(1, {
      games: [
        {
          id: 1,
          title: "Hades",
          changes: [{ field: "notes", from: "written after the preview", to: "theirs" }],
        },
      ],
      fingerprint: "fp-2",
    });
    restoreBackup.mockRejectedValueOnce(
      new ApiError("your library changed since that preview", 409, { preview: fresh }),
    );
    restoreBackup.mockResolvedValueOnce({
      restored: 1,
      unchanged: 0,
      notFound: [],
      recoveryFile: RECOVERY,
      conflicts: [],
    });

    const user = await pick();
    await user.click(await screen.findByRole("button", { name: "Apply restore" }));

    expect(await screen.findByText(/changed since that preview/)).toBeInTheDocument();
    const panel = screen.getByRole("region", { name: "Restore preview" });
    expect(panel).toHaveTextContent("notes “written after the preview” → “theirs”");

    await user.click(screen.getByRole("button", { name: "Apply restore" }));
    expect(restoreBackup).toHaveBeenLastCalledWith('{"version":1,"games":[]}', "fp-2");
    expect(await screen.findByText(/Restored 1 game/)).toBeInTheDocument();
  });

  it("names the games a restore couldn't place, so you know to sync first", async () => {
    previewRestore.mockResolvedValue(preview());
    restoreBackup.mockResolvedValue({
      restored: 1,
      unchanged: 0,
      notFound: ["Hades", "Celeste"],
      recoveryFile: RECOVERY,
      conflicts: [],
    });
    const user = await pick();
    await user.click(await screen.findByRole("button", { name: "Apply restore" }));

    expect(await screen.findByText(/Not in your library yet: Hades, Celeste/)).toBeInTheDocument();
  });

  it("surfaces a file the server refuses, such as a friend's library export", async () => {
    previewRestore.mockRejectedValue(
      new Error("this is a library export (the one for sharing or AI chats), not a backup"),
    );
    await pick("library.csv", "title,store,hours_played");

    expect(await screen.findByText(/this is a library export/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Apply restore" })).not.toBeInTheDocument();
  });
});

describe("library export", () => {
  it("links the downloads to the options you tick", async () => {
    const user = userEvent.setup();
    render(<Settings />);
    await screen.findByText(/10 games total/);

    expect(screen.getByRole("link", { name: "Save as CSV" })).toHaveAttribute(
      "href",
      "/api/library-export?format=csv&download=1",
    );

    await user.click(screen.getByLabelText("Only games I haven't finished or dropped"));
    // Notes start unticked: the file is for someone else.
    expect(screen.getByLabelText("Include my notes")).not.toBeChecked();
    await user.click(screen.getByLabelText("Include my notes"));
    expect(screen.getByRole("link", { name: "Save Friends JSON" })).toHaveAttribute(
      "href",
      "/api/library-export?format=json&comparison=1&download=1",
    );
    expect(screen.getByRole("link", { name: "Save as Markdown" })).toHaveAttribute(
      "href",
      "/api/library-export?format=md&unfinished=1&notes=1&download=1",
    );
  });

  it("copies the Markdown export for pasting into an AI chat", async () => {
    const user = userEvent.setup();
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    vi.mocked(api.libraryMarkdown).mockResolvedValue("# My game library");
    render(<Settings />);
    await screen.findByText(/10 games total/);

    await user.click(screen.getByLabelText("Include my notes"));
    await user.click(screen.getByRole("button", { name: "Copy for AI" }));

    expect(await screen.findByText(/Library copied/)).toBeInTheDocument();
    expect(api.libraryMarkdown).toHaveBeenCalledWith({
      unfinishedOnly: false,
      includeNotes: true,
    });
    expect(writeText).toHaveBeenCalledWith("# My game library");
  });

  it("starts the clipboard write during the click, before the export arrives", async () => {
    // Safari rejects a write that starts after an await, so the write has to
    // begin before the fetch resolves, carrying a promise for the text.
    const user = userEvent.setup();
    let resolveMarkdown: (text: string) => void = () => {};
    vi.mocked(api.libraryMarkdown).mockReturnValue(
      new Promise((resolve) => (resolveMarkdown = resolve)),
    );
    const written: Promise<Blob>[] = [];
    class FakeClipboardItem {
      constructor(items: Record<string, Promise<Blob>>) {
        written.push(items["text/plain"]);
      }
    }
    vi.stubGlobal("ClipboardItem", FakeClipboardItem);
    const write = vi.fn().mockResolvedValue(undefined);
    const writeText = vi.fn();
    Object.defineProperty(navigator, "clipboard", {
      value: { write, writeText },
      configurable: true,
    });
    try {
      render(<Settings />);
      await screen.findByText(/10 games total/);

      await user.click(screen.getByRole("button", { name: "Copy for AI" }));
      // The export hasn't come back yet, and the write is already under way.
      expect(write).toHaveBeenCalledTimes(1);
      expect(writeText).not.toHaveBeenCalled();

      resolveMarkdown("# My game library");
      expect(await (await written[0]).text()).toBe("# My game library");
      expect(await screen.findByText(/Library copied/)).toBeInTheDocument();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("reports a failed export even when the clipboard refused first", async () => {
    const user = userEvent.setup();
    let rejectMarkdown: (err: Error) => void = () => {};
    vi.mocked(api.libraryMarkdown).mockReturnValue(
      new Promise((_, reject) => (rejectMarkdown = reject)),
    );
    vi.stubGlobal(
      "ClipboardItem",
      class {
        constructor(_items: Record<string, Promise<Blob>>) {}
      },
    );
    const write = vi.fn().mockRejectedValue(new Error("Write permission denied."));
    Object.defineProperty(navigator, "clipboard", {
      value: { write, writeText: vi.fn() },
      configurable: true,
    });
    const unhandled = vi.fn();
    process.on("unhandledRejection", unhandled);
    try {
      render(<Settings />);
      await screen.findByText(/10 games total/);

      await user.click(screen.getByRole("button", { name: "Copy for AI" }));
      expect(await screen.findByText(/Write permission denied/)).toBeInTheDocument();
      // The export fails after the UI has already reported the denial.
      rejectMarkdown(new Error("500 Internal Server Error"));
      await new Promise((r) => setTimeout(r, 0));
      expect(unhandled).not.toHaveBeenCalled();
    } finally {
      process.off("unhandledRejection", unhandled);
      vi.unstubAllGlobals();
    }
  });
});
