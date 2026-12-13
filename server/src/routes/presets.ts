import { Router, type Response } from "express";
import {
  deletePreset,
  listPresets,
  parsePresetConfig,
  parsePresetName,
  PresetError,
  restoreBuiltins,
  savePreset,
} from "../lib/presets.js";

export const presetsRouter = Router();

/** Every route answers with the whole list, as the settings routes do, so the page never re-fetches. */
function handle(res: Response, work: () => number | void) {
  try {
    const status = work() ?? 200;
    res.status(status).json(listPresets());
  } catch (err) {
    if (err instanceof PresetError) return res.status(err.status).json({ error: err.message });
    throw err;
  }
}

presetsRouter.get("/presets", (_req, res) => {
  res.json(listPresets());
});

presetsRouter.post("/presets", (req, res) => {
  const body = (req.body ?? {}) as { name?: unknown; config?: unknown; replace?: unknown };
  handle(res, () => {
    const name = parsePresetName(body.name);
    const config = parsePresetConfig(body.config);
    return savePreset(name, config, body.replace === true) === "created" ? 201 : 200;
  });
});

presetsRouter.post("/presets/restore-builtins", (_req, res) => {
  handle(res, () => restoreBuiltins());
});

presetsRouter.delete("/presets/:name", (req, res) => {
  handle(res, () => deletePreset(req.params.name));
});
