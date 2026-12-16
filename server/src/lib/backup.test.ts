import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import Database from "better-sqlite3";
import { setDbForTests, getDb, type GameRow } from "../db.js";
import fs from "node:fs";
import path from "node:path";
import {
  BACKUP_KIND,
  BACKUP_VERSION,
  RECOVERY_FILES_KEPT,
  RECOVERY_KIND,
  exportBackup,
  importBackup,
  parseBackup,
  planFingerprint,
  planRestore,
  readRecoveryFile,
  StalePreviewError,
  recoveryDir,
  toCsv,
} from "./backup.js";
import { exportLibrary, toLibraryCsv, toLibraryMarkdown } from "./libraryExport.js";
import { useTempDataDir } from "../test-data-dir.js";
import { listPresets, savePreset, parsePresetConfig } from "./presets.js";

// Restores here write recovery files, and beforeEach deletes them. Both must
// happen in a throwaway folder, whichever config Vitest was started with.
const dataDir = useTempDataDir();
import { normalizeTitle } from "./match.js";
import { borrowGame, importShelfTitles, removeFromShelf, returnGame } from "./shelf.js";
import { applyShelfFill, classifyCatalogue, planShelfFill } from "./shelfIgdb.js";
import { ratedWiiGame } from "./fixtures/igdbConsoleCatalogue.js";

beforeEach(() => {
  setDbForTests(new Database(":memory:"));
  // Recovery files from one test would otherwise count toward the next one's.
  // Checked first, so a mistake here can never empty the real data/backups.
  if (!recoveryDir().startsWith(dataDir + path.sep)) {
    throw new Error(`refusing to clean ${recoveryDir()}: not under the test data folder`);
  }
  fs.rmSync(recoveryDir(), { recursive: true, force: true });
});

interface SeedGame {
  title: string;
  steam_appid?: number | null;
  status?: string;
  status_changed_at?: string | null;
  finished_at?: string | null;
  personal_rating?: number | null;
  notes?: string | null;
  queue_position?: number | null;
  hidden?: 0 | 1;
  difficulty_override?: number | null;
}

function seed(games: SeedGame[]) {
  const insert = getDb().prepare(`
    INSERT INTO games (title, normalized_title, store, steam_appid, status, status_changed_at,
      finished_at, personal_rating, notes, queue_position, hidden, difficulty_override)
    VALUES (@title, @norm, 'steam', @steam_appid, @status, @status_changed_at,
      @finished_at, @personal_rating, @notes, @queue_position, @hidden, @difficulty_override)
  `);
  for (const g of games) {
    insert.run({
      title: g.title,
      norm: g.title.toLowerCase(),
      steam_appid: g.steam_appid ?? null,
      status: g.status ?? "unplayed",
      status_changed_at: g.status_changed_at ?? null,
      finished_at: g.finished_at ?? null,
      personal_rating: g.personal_rating ?? null,
      notes: g.notes ?? null,
      queue_position: g.queue_position ?? null,
      hidden: g.hidden ?? 0,
      difficulty_override: g.difficulty_override ?? null,
    });
  }
}

/** Everything a restore is supposed to bring back, wiped. */
function wipeAuthoredColumns() {
  getDb().exec(`
    UPDATE games SET status = 'unplayed', status_changed_at = NULL, finished_at = NULL,
      personal_rating = NULL, notes = NULL, queue_position = NULL, hidden = 0,
      difficulty_override = NULL
  `);
}

const rowFor = (title: string) =>
  getDb().prepare("SELECT * FROM games WHERE title = ?").get(title) as GameRow;

describe("exportBackup", () => {
  it("carries only the games you did something to", () => {
    seed([
      { title: "Hades", personal_rating: 9 },
      { title: "Portal 2" },
      { title: "Celeste", notes: "stuck on chapter 7" },
      { title: "Dota 2", hidden: 1 },
    ]);

    // Portal 2 has nothing on it: re-syncing rebuilds that row exactly.
    expect(exportBackup().games.map((g) => g.title)).toEqual(["Hades", "Celeste", "Dota 2"]);
  });

  it("doesn't treat a status inferred from playtime as something you wrote", () => {
    seed([
      { title: "Hades", status: "playing" },
      { title: "Celeste", status: "playing", status_changed_at: "2024-01-01T00:00:00.000Z" },
    ]);

    expect(exportBackup().games.map((g) => g.title)).toEqual(["Celeste"]);
  });
});

describe("recommendation feedback in backups", () => {
  const setFeedback = (title: string, sql: string) =>
    getDb().prepare(`UPDATE games SET ${sql} WHERE title = ?`).run(title);

  beforeEach(() => {
    seed([{ title: "Hades" }, { title: "Celeste" }, { title: "Portal 2" }]);
    setFeedback("Hades", "never_recommend = 1");
    setFeedback("Celeste", "taste_feedback = -1");
    setFeedback("Portal 2", "snoozed_until = '2099-01-01T04:00:00.000Z'");
  });

  it("carries Never recommend and More/Less like this, but not a snooze", () => {
    const backup = exportBackup();
    // A snooze is over in days at most; restoring one weeks later is noise.
    expect(backup.games.map((g) => g.title)).toEqual(["Hades", "Celeste"]);
    expect(backup.games[0]).toMatchObject({ never_recommend: 1, taste_feedback: null });
    expect(backup.games[1]).toMatchObject({ never_recommend: 0, taste_feedback: -1 });
    expect(backup.version).toBe(BACKUP_VERSION);
  });

  it.each(["json", "csv"])("restores them from a %s backup", (format) => {
    const backup = exportBackup();
    const text = format === "json" ? JSON.stringify(backup) : toCsv(backup);
    getDb().exec("UPDATE games SET never_recommend = 0, taste_feedback = NULL");

    importBackup(parseBackup(text));
    expect(rowFor("Hades").never_recommend).toBe(1);
    expect(rowFor("Celeste").taste_feedback).toBe(-1);
  });

  it("refuses More/Less like this values other than 1 and -1", () => {
    const backup = { version: 2, games: [{ title: "Hades", taste_feedback: 2 }] };
    expect(() => parseBackup(JSON.stringify(backup))).toThrow(/taste_feedback must be 1 or -1/);
  });

  it("still restores a version 1 backup, which has neither field", () => {
    const old = { version: 1, games: [{ title: "Hades", personal_rating: 8 }] };
    importBackup(parseBackup(JSON.stringify(old)));
    expect(rowFor("Hades")).toMatchObject({ personal_rating: 8, never_recommend: 1 });
  });

  it("keeps feedback out of a library export, which is for sharing", () => {
    const exported = JSON.stringify(exportLibrary({ includeNotes: true }));
    expect(exported).not.toMatch(/never_recommend|taste_feedback|snoozed_until/);
  });
});

describe("round trip", () => {
  const authored: SeedGame[] = [
    {
      title: "Hades",
      steam_appid: 1145360,
      status: "finished",
      status_changed_at: "2024-03-01T10:00:00.000Z",
      finished_at: "2024-03-01T10:00:00.000Z",
      personal_rating: 9,
      notes: 'best run yet — "one more" every time',
      queue_position: 2,
      difficulty_override: 4,
    },
    {
      title: "Celeste",
      steam_appid: 504230,
      status: "abandoned",
      status_changed_at: "2024-02-01T10:00:00.000Z",
      personal_rating: 7,
      notes: "dropped at the swamp,\nmaybe later",
      queue_position: 1,
      hidden: 1,
    },
  ];

  it("restores everything a JSON backup carried", () => {
    seed(authored);
    const before = exportBackup();

    wipeAuthoredColumns();
    const summary = importBackup(parseBackup(JSON.stringify(before)));

    expect(summary).toMatchObject({ restored: 2, notFound: [] });
    expect(exportBackup().games).toEqual(before.games);
  });

  it("survives a note with commas, quotes and a newline in it through CSV", () => {
    seed(authored);
    const before = exportBackup();

    wipeAuthoredColumns();
    importBackup(parseBackup(toCsv(before)));

    expect(exportBackup().games).toEqual(before.games);
    expect(rowFor("Celeste").notes).toBe("dropped at the swamp,\nmaybe later");
  });

  it("reports a second restore as changing nothing", () => {
    seed(authored);
    const backup = exportBackup();

    importBackup(backup);

    expect(importBackup(backup)).toMatchObject({ restored: 0, unchanged: 2 });
  });
});

describe("importBackup", () => {
  it("matches on the appid, so a renamed game still finds its notes", () => {
    seed([{ title: "Hades", steam_appid: 1145360, personal_rating: 9 }]);
    const backup = exportBackup();

    getDb().prepare("UPDATE games SET title = 'Hades II', personal_rating = NULL").run();
    importBackup(backup);

    expect(rowFor("Hades II").personal_rating).toBe(9);
  });

  it("reports games it can't place instead of inventing them", () => {
    seed([{ title: "Hades", personal_rating: 9 }]);
    const backup = exportBackup();
    getDb().exec("DELETE FROM games");

    const summary = importBackup(backup);

    expect(summary).toMatchObject({ restored: 0, notFound: ["Hades"] });
    expect(getDb().prepare("SELECT COUNT(*) AS n FROM games").get()).toEqual({ n: 0 });
  });

  it("leaves a value alone where the backup has none for it", () => {
    seed([{ title: "Hades", personal_rating: 9, notes: "written since the backup" }]);
    const backup = exportBackup();
    backup.games[0].notes = null;

    importBackup(backup);

    expect(rowFor("Hades").notes).toBe("written since the backup");
  });

  it("renumbers the shortlist when restored positions collide", () => {
    seed([
      { title: "Hades", personal_rating: 9, queue_position: 1 },
      { title: "Celeste", personal_rating: 8, queue_position: 2 },
    ]);
    const backup = exportBackup();

    // Someone shortlisted something else while the backup sat on disk.
    getDb().exec("UPDATE games SET queue_position = 1 WHERE title = 'Celeste'");
    importBackup(backup);

    const positions = (
      getDb().prepare("SELECT title, queue_position FROM games ORDER BY queue_position").all() as {
        title: string;
        queue_position: number;
      }[]
    ).map((r) => [r.title, r.queue_position]);
    expect(positions).toEqual([
      ["Hades", 1],
      ["Celeste", 2],
    ]);
  });
});

describe("parseBackup", () => {
  it("rejects a rating the database would refuse, naming the game", () => {
    const backup = { version: 1, games: [{ title: "Hades", personal_rating: 50 }] };
    expect(() => parseBackup(JSON.stringify(backup))).toThrow(/Hades.*between 1 and 10/);
  });

  it("rejects an unknown status", () => {
    const backup = { version: 1, games: [{ title: "Hades", status: "completed" }] };
    expect(() => parseBackup(JSON.stringify(backup))).toThrow(/unknown status "completed"/);
  });

  it("rejects a file that isn't a backup at all", () => {
    expect(() => parseBackup("{ nope")).toThrow(/wouldn't parse/);
    expect(() => parseBackup("")).toThrow(/empty/);
    expect(() => parseBackup("name,hours\nHades,20")).toThrow(/`title` column/);
  });

  it("accepts a hand-written CSV with only the columns someone cared about", () => {
    seed([{ title: "Hades", status: "playing", personal_rating: 9, hidden: 1 }]);

    importBackup(parseBackup('title,notes\nHades,"a note typed by hand"'));

    // Columns the file never mentioned are left exactly as they were.
    expect(rowFor("Hades")).toMatchObject({
      notes: "a note typed by hand",
      status: "playing",
      personal_rating: 9,
      hidden: 1,
    });
  });

  it("refuses a backup written by a newer version", () => {
    const backup = { version: 99, games: [{ title: "Hades" }] };
    expect(() => parseBackup(JSON.stringify(backup))).toThrow(/version 99.*update the app/);
  });
});

describe("matching a hand-written title", () => {
  it("normalizes the title the same way the library did", () => {
    // Seeded through the real normalizer, as a sync would.
    const title = "Control";
    getDb()
      .prepare(
        "INSERT INTO games (title, normalized_title, store, notes) VALUES (?, ?, 'steam', NULL)",
      )
      .run(title, normalizeTitle(title));

    // Typed out by hand, with the edition suffix the store puts on it. Plain
    // lowercasing leaves "control: ultimate edition" and finds nothing.
    const summary = importBackup(
      parseBackup('title,notes\n"Control: Ultimate Edition","still my favourite"'),
    );

    expect(summary.notFound).toEqual([]);
    expect(rowFor(title).notes).toBe("still my favourite");
  });
});

describe("a library export is not a backup", () => {
  /**
   * The case that started this: a friend's library export, fed to restore,
   * used to apply. It turned your Playing into their Finished with no finish
   * date, and put their notes over yours.
   */
  function friendsExport() {
    seed([{ title: "Hades", status: "finished", notes: "friend's notes" }]);
    const data = exportLibrary({ includeNotes: true });
    setDbForTests(new Database(":memory:"));
    seed([
      {
        title: "Hades",
        status: "playing",
        status_changed_at: "2024-01-01T00:00:00.000Z",
        personal_rating: 5,
        notes: "my notes",
      },
    ]);
    return data;
  }

  it.each([
    ["JSON", (d: ReturnType<typeof exportLibrary>) => JSON.stringify(d)],
    ["CSV", toLibraryCsv],
    ["Markdown", toLibraryMarkdown],
  ])("refuses one saved as %s, and changes nothing", (_format, write) => {
    const text = write(friendsExport());

    expect(() => importBackup(parseBackup(text))).toThrow(/library export.*can't be restored/);
    expect(rowFor("Hades")).toMatchObject({
      status: "playing",
      notes: "my notes",
      personal_rating: 5,
      finished_at: null,
    });
  });

  it("refuses a JSON export from before files said what they were", () => {
    // Exports made before `kind` existed have `options` and no version.
    const { kind: _kind, ...old } = friendsExport();
    expect(() => parseBackup(JSON.stringify(old))).toThrow(/library export/);
  });
});

describe("what a backup file has to look like", () => {
  it("says what it is", () => {
    seed([{ title: "Hades", personal_rating: 9 }]);
    expect(exportBackup().kind).toBe(BACKUP_KIND);
  });

  it("still takes a backup made before files carried a kind", () => {
    seed([{ title: "Hades" }]);
    const old = { version: 1, exportedAt: "", games: [{ title: "Hades", personal_rating: 8 }] };

    importBackup(parseBackup(JSON.stringify(old)));

    expect(rowFor("Hades").personal_rating).toBe(8);
  });

  it("refuses JSON with neither a kind nor a version", () => {
    expect(() => parseBackup(JSON.stringify({ games: [{ title: "Hades" }] }))).toThrow(
      /no `kind` or `version`/,
    );
  });

  it("refuses a file that names some other kind", () => {
    expect(() => parseBackup(JSON.stringify({ kind: "playlist", games: [] }))).toThrow(
      /says it's a "playlist"/,
    );
  });

  it("names the columns a backup doesn't have, rather than dropping them", () => {
    expect(() => parseBackup("title,notes,mood\nHades,x,happy")).toThrow(/`mood`.*remove it/);
  });
});

describe("planRestore", () => {
  it("lists each change, field by field, and writes nothing", () => {
    seed([
      { title: "Hades", personal_rating: 6, notes: "old" },
      { title: "Celeste", personal_rating: 9 },
    ]);
    const backup = parseBackup(
      "title,personal_rating,notes\nHades,9,new\nCeleste,9,\nOuter Wilds,10,",
    );

    const plan = planRestore(backup);

    expect(plan.games).toEqual([
      {
        id: 1,
        title: "Hades",
        changes: [
          { field: "personal_rating", from: 6, to: 9 },
          { field: "notes", from: "old", to: "new" },
        ],
      },
    ]);
    expect(plan.unchanged).toBe(1);
    expect(plan.notFound).toEqual(["Outer Wilds"]);
    expect(rowFor("Hades")).toMatchObject({ personal_rating: 6, notes: "old" });
  });

  it("plans a game named twice the way it will be applied: in order", () => {
    seed([{ title: "Hades", personal_rating: 6 }]);

    const plan = planRestore(parseBackup("title,personal_rating,notes\nHades,7,\nHades,,a note"));

    expect(plan.games[0].changes).toEqual([
      { field: "personal_rating", from: 6, to: 7 },
      { field: "notes", from: null, to: "a note" },
    ]);
  });
});

describe("the recovery file a restore saves first", () => {
  it("is written only when something changes", () => {
    seed([{ title: "Hades", personal_rating: 9 }]);
    const backup = exportBackup();

    expect(importBackup(backup).recoveryFile).toBeNull();
    expect(fs.existsSync(recoveryDir())).toBe(false);
  });

  it("undoes a restore exactly, clearing what the restore filled in", () => {
    seed([
      { title: "Hades", status: "playing", personal_rating: 6, notes: "mine" },
      { title: "Celeste" },
    ]);
    const before = [rowFor("Hades"), rowFor("Celeste")];

    const summary = importBackup(
      parseBackup(
        "title,status,personal_rating,notes,finished_at\n" +
          "Hades,finished,9,theirs,2024-05-01\nCeleste,,,a new note,",
      ),
    );
    expect(summary.restored).toBe(2);
    expect(rowFor("Celeste").notes).toBe("a new note");

    const recovery = readRecoveryFile(summary.recoveryFile!);
    expect(recovery.kind).toBe(RECOVERY_KIND);
    expect(recovery.games.map((g) => g.title)).toEqual(["Hades", "Celeste"]);
    importBackup(recovery);

    // A normal restore never clears a field; this one has to, or Celeste keeps
    // a note it never had and Hades keeps a finish date.
    expect([rowFor("Hades"), rowFor("Celeste")]).toEqual(before);
  });

  it("keeps only the most recent ones", () => {
    seed([{ title: "Hades" }]);
    for (let i = 1; i <= RECOVERY_FILES_KEPT + 3; i++) {
      // Distinct names: two restores in the same millisecond would share one.
      fs.mkdirSync(recoveryDir(), { recursive: true });
      fs.writeFileSync(
        path.join(
          recoveryDir(),
          `before-restore-2020-01-01T00-00-00-${String(i).padStart(3, "0")}Z-0000abcd.json`,
        ),
        "{}",
      );
    }

    const { recoveryFile } = importBackup(parseBackup("title,personal_rating\nHades,7"));

    const files = fs.readdirSync(recoveryDir()).sort();
    expect(files).toHaveLength(RECOVERY_FILES_KEPT);
    expect(files).toContain(recoveryFile);
    expect(files).not.toContain("before-restore-2020-01-01T00-00-00-001Z-0000abcd.json");
  });

  it("is read back by name only, never by path", () => {
    expect(() => readRecoveryFile("../games.db")).toThrow(/isn't the name of a recovery file/);
    expect(() => readRecoveryFile("before-restore-2020-01-01T00-00-00-000Z-0000abcd.json")).toThrow(
      /is gone/,
    );
  });

  it("refuses to undo from a file that isn't a recovery file", () => {
    seed([{ title: "Hades", personal_rating: 9 }]);
    const name = "before-restore-2020-01-01T00-00-00-000Z-0000abcd.json";
    fs.mkdirSync(recoveryDir(), { recursive: true });
    fs.writeFileSync(path.join(recoveryDir(), name), JSON.stringify(exportBackup()));

    expect(() => readRecoveryFile(name)).toThrow(/isn't a recovery file/);
  });
});

describe("the shortlist around a restore", () => {
  const order = () =>
    (
      getDb()
        .prepare("SELECT title FROM games WHERE queue_position IS NOT NULL ORDER BY queue_position")
        .all() as { title: string }[]
    ).map((r) => r.title);

  it("previews the games a restored position pushes down, not only the one it names", () => {
    // Hades first, so it has the lower id: compactQueue breaks a tie on
    // position by id, which is what puts it ahead of Celeste here.
    seed([
      { title: "Hades", queue_position: 2 },
      { title: "Celeste", queue_position: 1 },
    ]);

    const plan = planRestore(parseBackup("title,queue_position\nHades,1"));

    expect(plan.games).toEqual([
      { id: 1, title: "Hades", changes: [{ field: "queue_position", from: 2, to: 1 }] },
      { id: 2, title: "Celeste", changes: [{ field: "queue_position", from: 1, to: 2 }] },
    ]);
    // Celeste wasn't in the file, so it isn't counted as matching it either.
    expect(plan.unchanged).toBe(0);
  });

  it("puts the old order back on undo", () => {
    seed([
      { title: "Hades", queue_position: 2 },
      { title: "Celeste", queue_position: 1 },
      { title: "Tunic", queue_position: 3 },
    ]);

    const summary = importBackup(parseBackup("title,queue_position\nHades,1"));
    expect(order()).toEqual(["Hades", "Celeste", "Tunic"]);

    importBackup(readRecoveryFile(summary.recoveryFile!));
    expect(order()).toEqual(["Celeste", "Hades", "Tunic"]);
  });
});

describe("applying only what was previewed", () => {
  it("applies when the library hasn't changed since the preview", () => {
    seed([{ title: "Hades", personal_rating: 6 }]);
    const backup = parseBackup("title,personal_rating\nHades,9");
    const fingerprint = planFingerprint(planRestore(backup));

    importBackup(backup, { expectedFingerprint: fingerprint });

    expect(rowFor("Hades").personal_rating).toBe(9);
  });

  it("refuses, with the new plan, when the library changed in between", () => {
    seed([{ title: "Hades", personal_rating: 6, notes: "mine" }]);
    const backup = parseBackup("title,personal_rating,notes\nHades,9,theirs");
    const fingerprint = planFingerprint(planRestore(backup));
    // An edit in another tab after the preview was shown.
    getDb().prepare("UPDATE games SET notes = 'written after the preview'").run();

    let error: unknown;
    try {
      importBackup(backup, { expectedFingerprint: fingerprint });
    } catch (err) {
      error = err;
    }

    expect(error).toBeInstanceOf(StalePreviewError);
    expect((error as StalePreviewError).plan.games[0].changes).toContainEqual({
      field: "notes",
      from: "written after the preview",
      to: "theirs",
    });
    expect(rowFor("Hades")).toMatchObject({
      personal_rating: 6,
      notes: "written after the preview",
    });
  });
});

describe("undo reverts that restore and nothing else", () => {
  const undo = (file: string) => importBackup(readRecoveryFile(file));

  it("keeps a field you changed after the restore, and says so", () => {
    seed([{ title: "Hades", personal_rating: 6, notes: "before" }]);
    const { recoveryFile } = importBackup(parseBackup("title,personal_rating\nHades,9"));
    // Written after the restore, on a field the restore never touched.
    getDb().prepare("UPDATE games SET notes = 'written after'").run();

    const summary = undo(recoveryFile!);

    expect(rowFor("Hades")).toMatchObject({ personal_rating: 6, notes: "written after" });
    expect(summary.conflicts).toEqual([]);
  });

  it("leaves a field the restore changed alone if you've changed it again", () => {
    seed([{ title: "Hades", personal_rating: 6, notes: "before" }]);
    const { recoveryFile } = importBackup(
      parseBackup("title,personal_rating,notes\nHades,9,from the file"),
    );
    getDb().prepare("UPDATE games SET notes = 'edited since'").run();

    const plan = planRestore(readRecoveryFile(recoveryFile!));
    const summary = undo(recoveryFile!);

    // The preview and the result both name it.
    expect(plan.conflicts).toEqual([{ title: "Hades", fields: ["notes"] }]);
    expect(summary.conflicts).toEqual([{ title: "Hades", fields: ["notes"] }]);
    expect(rowFor("Hades")).toMatchObject({ personal_rating: 6, notes: "edited since" });
  });

  it("doesn't touch the notes of a game the restore only moved down the shortlist", () => {
    seed([
      { title: "Hades", queue_position: 2 },
      { title: "Celeste", queue_position: 1, notes: "before" },
    ]);
    const { recoveryFile } = importBackup(parseBackup("title,queue_position\nHades,1"));
    getDb().prepare("UPDATE games SET notes = 'written after' WHERE title = 'Celeste'").run();

    undo(recoveryFile!);

    expect(rowFor("Celeste")).toMatchObject({ queue_position: 1, notes: "written after" });
    expect(rowFor("Hades").queue_position).toBe(2);
  });

  it("can itself be undone", () => {
    seed([{ title: "Hades", personal_rating: 6 }]);
    const first = importBackup(parseBackup("title,personal_rating\nHades,9"));

    const undone = undo(first.recoveryFile!);
    expect(rowFor("Hades").personal_rating).toBe(6);
    undo(undone.recoveryFile!);

    expect(rowFor("Hades").personal_rating).toBe(9);
  });

  it("refuses a recovery entry that would write a value the database wouldn't take", () => {
    const file = {
      kind: RECOVERY_KIND,
      version: 1,
      games: [{ title: "Hades", revert: { personal_rating: { from: 50, to: 9 } } }],
    };
    expect(() => parseBackup(JSON.stringify(file))).toThrow(/between 1 and 10/);
  });
});

describe("two restores in the same millisecond", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("each keep their own recovery file", () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-13T10:00:00.000Z"));
    seed([{ title: "Hades", personal_rating: 6 }]);

    const first = importBackup(parseBackup("title,personal_rating\nHades,7"));
    const second = importBackup(parseBackup("title,personal_rating\nHades,8"));

    expect(first.recoveryFile).not.toBe(second.recoveryFile);
    expect(readRecoveryFile(first.recoveryFile!).games[0].revert).toEqual({
      personal_rating: { from: 6, to: 7 },
    });
  });
});

it("backs up progress on its own and undoes restores", () => {
  seed([{ title: "Journey" }]);
  getDb().exec("UPDATE games SET progress_pct=45");
  const backup = exportBackup();
  for (const file of [JSON.stringify(backup), toCsv(backup)]) {
    getDb().exec("UPDATE games SET progress_pct=NULL");
    const result = importBackup(parseBackup(file));
    expect(rowFor("Journey").progress_pct).toBe(45);
    importBackup(readRecoveryFile(result.recoveryFile!));
    expect(rowFor("Journey").progress_pct).toBeNull();
  }
});

describe("presets in backups", () => {
  const lunch = parsePresetConfig({ mode: "quick-wins", timeMode: "play-for", budget: 1 });
  const friday = parsePresetConfig({ mode: "play-next", mood: "story" });
  const mine = () =>
    listPresets()
      .presets.filter((p) => !p.builtin)
      .map((p) => [p.name, p.config.mode]);

  it("rejects duplicate names before a restore could make undo ambiguous", () => {
    const presets = [
      { name: "Lunch", config: lunch },
      { name: " lunch ", config: friday },
    ];
    expect(() => parseBackup(JSON.stringify({ ...exportBackup(), presets }))).toThrow(/duplicate/i);
  });

  it("round-trips names distinct under SQLite NOCASE", () => {
    savePreset("Été", lunch);
    savePreset("été", friday);
    const backup = parseBackup(JSON.stringify(exportBackup()));
    expect(planRestore(backup).presets).toEqual([]);
    setDbForTests(new Database(":memory:"));
    importBackup(backup);
    expect(mine()).toEqual([
      ["Été", lunch.mode],
      ["été", friday.mode],
    ]);
  });

  it("carries your own presets, not the built-ins", () => {
    savePreset("Lunch", lunch);
    const backup = exportBackup();
    expect(backup.presets).toEqual([{ name: "Lunch", config: lunch }]);
  });

  it("restores them into a fresh library, and previews them first", () => {
    savePreset("Lunch", lunch);
    const text = JSON.stringify(exportBackup());
    setDbForTests(new Database(":memory:"));

    const plan = planRestore(parseBackup(text));
    expect(plan.presets).toEqual([{ name: "Lunch", from: null, to: lunch }]);
    expect(mine()).toEqual([]);

    const summary = importBackup(parseBackup(text));
    expect(summary.presetsRestored).toBe(1);
    expect(mine()).toEqual([["Lunch", "quick-wins"]]);
  });

  it("replaces a preset of the same name and leaves the others alone", () => {
    savePreset("Lunch", lunch);
    const text = JSON.stringify(exportBackup());
    savePreset("lunch", friday, true);
    savePreset("Friday", friday);

    importBackup(parseBackup(text));
    expect(mine()).toEqual([
      ["Lunch", "quick-wins"],
      ["Friday", "play-next"],
    ]);
    // A second restore changes nothing.
    expect(planRestore(parseBackup(text)).presets).toEqual([]);
  });

  it("is undone by the recovery file: added presets go, replaced ones come back", () => {
    savePreset("Lunch", lunch);
    savePreset("Friday", friday);
    const text = JSON.stringify(exportBackup());
    setDbForTests(new Database(":memory:"));
    savePreset("Lunch", friday);

    const summary = importBackup(parseBackup(text));
    expect(summary.recoveryFile).not.toBeNull();
    importBackup(readRecoveryFile(summary.recoveryFile!));
    expect(mine()).toEqual([["Lunch", "play-next"]]);
  });

  it("leaves a preset you changed after the restore alone on undo, and says so", () => {
    savePreset("Lunch", lunch);
    const text = JSON.stringify(exportBackup());
    setDbForTests(new Database(":memory:"));
    const summary = importBackup(parseBackup(text));
    savePreset("Lunch", friday, true);

    const undo = importBackup(readRecoveryFile(summary.recoveryFile!));
    expect(undo.presetConflicts).toEqual(["Lunch"]);
    expect(mine()).toEqual([["Lunch", "play-next"]]);
  });

  it("still restores a version 2 backup and a CSV, which have no presets", () => {
    seed([{ title: "Hades" }]);
    savePreset("Lunch", lunch);
    importBackup(
      parseBackup(JSON.stringify({ version: 2, games: [{ title: "Hades", notes: "x" }] })),
    );
    importBackup(parseBackup("title,notes\nHades,y"));
    expect(mine()).toEqual([["Lunch", "quick-wins"]]);
  });

  it("refuses a preset the app wouldn't save, naming it", () => {
    const bad = (presets: unknown) =>
      JSON.stringify({ kind: BACKUP_KIND, version: 3, games: [], presets });
    expect(() => parseBackup(bad([{ name: "Lunch", config: { mode: "nope" } }]))).toThrow(
      /preset "Lunch": mode must be/,
    );
    expect(() => parseBackup(bad("lots"))).toThrow(/presets/);
  });

  describe("when a release ships a built-in named like a preset you saved", () => {
    // What a library from before 8c holds: your own "Console night".
    const yoursFromBefore = () =>
      getDb()
        .prepare("INSERT INTO presets (name, config) VALUES (?, ?)")
        .run("Console night", JSON.stringify(friday));

    it('keeps yours as "Console night (custom)", beside the built-in', () => {
      yoursFromBefore();
      const names = listPresets().presets.map((p) => [p.name, p.builtin]);
      expect(names).toContainEqual(["Console night", true]);
      expect(names).toContainEqual(["Console night (custom)", false]);
    });

    it("exports it under the new name, and that backup restores", () => {
      yoursFromBefore();
      const text = JSON.stringify(exportBackup());
      setDbForTests(new Database(":memory:"));
      importBackup(parseBackup(text));
      expect(mine()).toEqual([["Console night (custom)", "play-next"]]);
    });

    it("restores a backup made before the release onto the renamed preset, not a second copy", () => {
      const old = JSON.stringify({
        kind: BACKUP_KIND,
        version: 3,
        games: [],
        presets: [{ name: "Console night", config: lunch }],
      });
      yoursFromBefore();
      importBackup(parseBackup(old));
      expect(mine()).toEqual([["Console night (custom)", "quick-wins"]]);
    });

    it('picks the next free name when the file already holds "(custom)"', () => {
      const both = parseBackup(
        JSON.stringify({
          kind: BACKUP_KIND,
          version: 3,
          games: [],
          presets: [
            { name: "weekend", config: lunch },
            { name: "Weekend (custom)", config: friday },
          ],
        }),
      );
      expect(both.presets!.map((p) => p.name)).toEqual(["Weekend (custom 2)", "Weekend (custom)"]);
    });
  });

  it("keeps presets out of a library export, which is for sharing", () => {
    savePreset("Lunch", lunch);
    expect(JSON.stringify(exportLibrary({ includeNotes: true }))).not.toMatch(/Lunch|preset/i);
  });
});

describe("the borrowed shelf in backups", () => {
  const shelfRow = (title: string, platform = "wii") =>
    getDb()
      .prepare("SELECT * FROM games WHERE title = ? AND platform = ?")
      .get(title, platform) as GameRow;

  it("puts each copy's notes back on the right one when a PC game and a shelf disc share a title", () => {
    seed([{ title: "Resident Evil 4", notes: "the Steam one" }]);
    importShelfTitles("Resident Evil 4", "wii", ["Resident Evil 4"]);
    const wii = shelfRow("Resident Evil 4");
    getDb().prepare("UPDATE games SET notes = 'pointer controls!' WHERE id = ?").run(wii.id);
    borrowGame(wii.id);

    const backup = parseBackup(JSON.stringify(exportBackup()));
    getDb().exec("UPDATE games SET notes = NULL");
    getDb().exec(
      "UPDATE games SET ownership = 'borrowable', borrowed_at = NULL WHERE store = 'shelf'",
    );
    importBackup(backup);

    expect(rowFor("Resident Evil 4").notes).toBe("the Steam one");
    expect(shelfRow("Resident Evil 4")).toMatchObject({
      notes: "pointer controls!",
      ownership: "borrowed",
    });
    expect(shelfRow("Resident Evil 4").borrowed_at).not.toBeNull();
  });

  it("clears the borrowed date when a backup puts a borrowed disc back on the shelf, and undo restores it", () => {
    importShelfTitles("Super Mario Galaxy", "wii");
    const galaxy = shelfRow("Super Mario Galaxy");
    getDb().prepare("UPDATE games SET notes = 'star bits' WHERE id = ?").run(galaxy.id);
    const onShelf = parseBackup(JSON.stringify(exportBackup()));

    borrowGame(galaxy.id);
    const borrowedAt = shelfRow("Super Mario Galaxy").borrowed_at;
    expect(planRestore(onShelf).games[0].changes).toEqual([
      { field: "ownership", from: "borrowed", to: "borrowable" },
      { field: "borrowed_at", from: borrowedAt, to: null },
    ]);
    const summary = importBackup(onShelf);
    expect(shelfRow("Super Mario Galaxy")).toMatchObject({
      ownership: "borrowable",
      borrowed_at: null,
    });

    importBackup(readRecoveryFile(summary.recoveryFile!));
    expect(shelfRow("Super Mario Galaxy")).toMatchObject({
      ownership: "borrowed",
      borrowed_at: borrowedAt,
    });
  });

  it("keeps a disc you borrowed and returned marked as once borrowed across a fresh start", () => {
    importShelfTitles("Wii Sports", "wii");
    const id = shelfRow("Wii Sports").id;
    borrowGame(id);
    returnGame(id);
    const backup = parseBackup(JSON.stringify(exportBackup()));
    expect(backup.games.map((g) => [g.title, g.was_borrowed])).toEqual([["Wii Sports", 1]]);

    setDbForTests(new Database(":memory:"));
    importShelfTitles("Wii Sports", "wii");
    importBackup(backup);
    expect(shelfRow("Wii Sports")).toMatchObject({ ownership: "borrowable", was_borrowed: 1 });
  });

  it("carries an unrated disc you picked by hand, so a fresh start can keep it again", () => {
    const catalogue = classifyCatalogue([
      ratedWiiGame(1, "Hidden Gem", null),
      ratedWiiGame(2, "Shovelware", null),
    ]);
    applyShelfFill(
      catalogue,
      60,
      planShelfFill(catalogue, 60, false).fingerprint,
      ["wii:1"],
      false,
    );
    const backup = parseBackup(JSON.stringify(exportBackup()));
    expect(backup.games.map((g) => [g.title, g.shelf_kept])).toEqual([["Hidden Gem", 1]]);

    // A fresh start: fill with everything, restore, then turn unrated games off.
    setDbForTests(new Database(":memory:"));
    applyShelfFill(catalogue, 60, planShelfFill(catalogue, 60, true).fingerprint);
    importBackup(backup);
    expect(shelfRow("Hidden Gem").shelf_kept).toBe(1);
    expect(planShelfFill(catalogue, 60, false).remove.map((g) => g.title)).toEqual(["Shovelware"]);
  });

  it("never clears once-borrowed from a file made before the borrow", () => {
    importShelfTitles("Okami", "wii");
    const id = shelfRow("Okami").id;
    getDb().prepare("UPDATE games SET notes = 'brush' WHERE id = ?").run(id);
    const before = parseBackup(JSON.stringify(exportBackup()));
    borrowGame(id);
    returnGame(id);
    expect(planRestore(before).games).toEqual([]);
    importBackup(before);
    expect(shelfRow("Okami").was_borrowed).toBe(1);
  });

  it("brings back the removed-from-shelf list, and undo takes out only what it added", () => {
    importShelfTitles("Wii Music\nSuper Mario Galaxy", "wii");
    removeFromShelf(shelfRow("Wii Music").id);
    const backup = parseBackup(JSON.stringify(exportBackup()));
    expect(backup.version).toBe(BACKUP_VERSION);
    expect(backup.shelfRemoved?.map((e) => e.title)).toEqual(["Wii Music"]);

    setDbForTests(new Database(":memory:"));
    const summary = importBackup(backup);
    expect(summary.shelfRemoved).toBe(1);
    // It stays off the shelf when pasted again.
    expect(importShelfTitles("Wii Music", "wii").added).toBe(0);

    importBackup(readRecoveryFile(summary.recoveryFile!));
    expect(importShelfTitles("Wii Music", "wii").added).toBe(1);
  });

  it("restores a backup from before the shelf existed, as PC games", () => {
    seed([{ title: "Hades" }]);
    const old = JSON.stringify({
      kind: BACKUP_KIND,
      version: 4,
      exportedAt: "2026-11-01T00:00:00Z",
      games: [{ title: "Hades", normalized_title: "hades", store: "steam", personal_rating: 9 }],
    });
    const summary = importBackup(parseBackup(old));
    expect(summary.restored).toBe(1);
    expect(rowFor("Hades")).toMatchObject({
      personal_rating: 9,
      platform: "pc",
      ownership: "owned",
    });
  });

  it("refuses a file that would make a PC game borrowed, or a shelf disc owned", () => {
    const file = (game: Record<string, unknown>) =>
      JSON.stringify({ kind: BACKUP_KIND, version: BACKUP_VERSION, games: [game] });
    expect(() => parseBackup(file({ title: "Hades", ownership: "borrowed" }))).toThrow(
      /PC game can't be borrowed/,
    );
    expect(() =>
      parseBackup(file({ title: "Metroid Prime", platform: "gamecube", ownership: "owned" })),
    ).toThrow(/borrowed shelf/);
    expect(() => parseBackup(file({ title: "Mario 64", platform: "n64" }))).toThrow(
      /unknown platform/,
    );
  });
});
