import { Router, type Request, type Response } from "express";
import {
  exportBackup,
  importBackup,
  parseBackup,
  planFingerprint,
  planRestore,
  readRecoveryFile,
  StalePreviewError,
  toCsv,
  type Backup,
  type RestorePlan,
} from "../lib/backup.js";

/**
 * A plan as the preview sends it. Activity goes as counts: the page only says
 * how many entries a file adds, and a long history would otherwise send the
 * whole file straight back. The fingerprint is still of the full plan.
 */
function previewOf(kind: Backup["kind"], plan: RestorePlan) {
  return {
    kind,
    ...plan,
    activity: { add: plan.activity.add.length, drop: plan.activity.drop.length },
    fingerprint: planFingerprint(plan),
  };
}

// A restore body is a whole backup file in one field, so it parses under a
// larger limit than the rest of the API. That parser lives in `app.ts` — it
// covers everything under /api/import, preview and undo included, and it only
// works ahead of the app-wide one, which a router-level parser can't be.
export const backupRouter = Router();

backupRouter.get("/export", (req, res) => {
  const backup = exportBackup();
  const csv = req.query.format === "csv";
  const date = new Date().toISOString().slice(0, 10);
  res.setHeader(
    "Content-Disposition",
    `attachment; filename="whatgamesnext-backup-${date}.${csv ? "csv" : "json"}"`,
  );
  if (csv) {
    res.type("text/csv").send(toCsv(backup));
  } else {
    res.type("application/json").send(JSON.stringify(backup, null, 2));
  }
});

/** The file text from a restore body, or null after answering 400 itself. */
function bodyText(req: Request, res: Response) {
  const text = (req.body as { text?: unknown }).text;
  if (!text || typeof text !== "string") {
    res.status(400).json({ error: "body must be { text: string } — a backup file" });
    return null;
  }
  return text;
}

/** Parse failures name the game and the field, so they're worth showing. */
function badRequest(res: Response, err: unknown) {
  res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
}

/** What a restore would change, game by game. Writes nothing. */
backupRouter.post("/import/preview", (req, res) => {
  const text = bodyText(req, res);
  if (text == null) return;
  try {
    const backup = parseBackup(text);
    const plan = planRestore(backup);
    res.json(previewOf(backup.kind, plan));
  } catch (err) {
    badRequest(res, err);
  }
});

backupRouter.post("/import", (req, res) => {
  const text = bodyText(req, res);
  if (text == null) return;
  // From the preview, so a restore applies only what was shown. Optional:
  // a script restoring a file it never previewed can still do so.
  const fingerprint = (req.body as { fingerprint?: unknown }).fingerprint;
  let backup;
  try {
    backup = parseBackup(text);
    res.json(
      importBackup(backup, {
        expectedFingerprint: typeof fingerprint === "string" ? fingerprint : undefined,
      }),
    );
  } catch (err) {
    if (err instanceof StalePreviewError && backup) {
      return res
        .status(409)
        .json({ error: err.message, preview: previewOf(backup.kind, err.plan) });
    }
    badRequest(res, err);
  }
});

/**
 * Put back the recovery file a restore saved. It's a restore like any other,
 * so it saves one of its own first: undoing the undo is the same button.
 */
backupRouter.post("/import/undo", (req, res) => {
  const file = (req.body as { file?: unknown }).file;
  if (!file || typeof file !== "string") {
    return res.status(400).json({ error: "body must be { file: string } — a recovery file name" });
  }
  try {
    res.json(importBackup(readRecoveryFile(file)));
  } catch (err) {
    badRequest(res, err);
  }
});
