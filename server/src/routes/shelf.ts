import { Router, type Response } from "express";
import {
  borrowGame,
  importShelfTitles,
  isConsole,
  listRemoved,
  planShelfImport,
  removeFromShelf,
  restoreRemoved,
  returnGame,
  shelfCounts,
  ShelfError,
} from "../lib/shelf.js";
import { toApi } from "./library.js";

export const shelfRouter = Router();

function handle(res: Response, work: () => unknown) {
  try {
    res.json(work());
  } catch (err) {
    if (err instanceof ShelfError) return res.status(err.status).json({ error: err.message });
    throw err;
  }
}

/** The pasted list and its console, checked the same way for preview and import. */
function readPaste(body: unknown): { text: string; platform: "wii" | "gamecube" } {
  const b = (body ?? {}) as { text?: unknown; platform?: unknown };
  if (typeof b.text !== "string" || !b.text.trim()) {
    throw new ShelfError("body must include text: one title per line");
  }
  if (!isConsole(b.platform)) throw new ShelfError("platform must be wii or gamecube");
  return { text: b.text, platform: b.platform as "wii" | "gamecube" };
}

shelfRouter.get("/shelf", (_req, res) => {
  res.json({ ...shelfCounts(), removedGames: listRemoved() });
});

shelfRouter.post("/shelf/preview", (req, res) => {
  handle(res, () => {
    const { text, platform } = readPaste(req.body);
    return planShelfImport(text, platform);
  });
});

shelfRouter.post("/shelf/import", (req, res) => {
  handle(res, () => {
    const { text, platform } = readPaste(req.body);
    const keep = (req.body as { keepConsole?: unknown }).keepConsole;
    if (keep !== undefined && (!Array.isArray(keep) || keep.some((t) => typeof t !== "string"))) {
      throw new ShelfError("keepConsole must be a list of titles");
    }
    return importShelfTitles(text, platform, (keep as string[] | undefined) ?? []);
  });
});

shelfRouter.post("/games/:id/borrow", (req, res) => {
  handle(res, () => toApi(borrowGame(Number(req.params.id))));
});

shelfRouter.post("/games/:id/return", (req, res) => {
  handle(res, () => toApi(returnGame(Number(req.params.id))));
});

shelfRouter.delete("/shelf/games/:id", (req, res) => {
  handle(res, () => {
    removeFromShelf(Number(req.params.id));
    return { ...shelfCounts(), removedGames: listRemoved() };
  });
});

shelfRouter.post("/shelf/removed/:id/restore", (req, res) => {
  handle(res, () => {
    const game = restoreRemoved(Number(req.params.id));
    return { game: toApi(game), ...shelfCounts(), removedGames: listRemoved() };
  });
});
