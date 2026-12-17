import { Router } from "express";
import {
  dismissRecap,
  openRecap,
  RECAP_GAPS,
  recapSettings,
  setRecapGap,
  type RecapGap,
} from "../lib/recap.js";

export const recapRouter = Router();

/**
 * The app was opened. A POST, not a GET: deciding the recap is due records
 * it as shown, so a second tab gets nothing (lib/recap.ts).
 */
recapRouter.post("/recap/open", (_req, res) => {
  res.json({ recap: openRecap() });
});

/** Names the recap it closes (its `shownAt`); a stale one is answered, not refused. */
recapRouter.post("/recap/dismiss", (req, res) => {
  const shownAt = (req.body as { shownAt?: unknown }).shownAt;
  if (typeof shownAt !== "string") {
    return res.status(400).json({ error: "shownAt must be the recap's shownAt" });
  }
  res.json({ ...recapSettings(), dismissed: dismissRecap(shownAt) });
});

recapRouter.get("/recap/settings", (_req, res) => {
  res.json(recapSettings());
});

recapRouter.put("/recap/settings", (req, res) => {
  const gap = (req.body as { gapDays?: unknown }).gapDays;
  if (typeof gap !== "number" || !(RECAP_GAPS as readonly number[]).includes(gap)) {
    return res.status(400).json({ error: `gapDays must be one of: ${RECAP_GAPS.join(", ")}` });
  }
  setRecapGap(gap as RecapGap);
  res.json(recapSettings());
});
