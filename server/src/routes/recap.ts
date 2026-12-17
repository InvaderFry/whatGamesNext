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

recapRouter.post("/recap/dismiss", (_req, res) => {
  dismissRecap();
  res.json(recapSettings());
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
