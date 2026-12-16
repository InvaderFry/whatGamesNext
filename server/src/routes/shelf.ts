import { Router, type Response } from "express";
import {
  borrowGame,
  borrowGames,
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
import {
  applyShelfFill,
  classifyCatalogue,
  DEFAULT_MIN_RATING,
  heldCatalogue,
  holdCatalogue,
  isValidMinRating,
  planShelfFill,
  StaleShelfPlanError,
} from "../lib/shelfIgdb.js";
import { fetchConsoleCatalogue, igdbConfigured } from "../sources/igdb.js";
import { toApi } from "./library.js";

export const shelfRouter = Router();

function handle(res: Response, work: () => unknown) {
  try {
    res.json(work());
  } catch (err) {
    if (err instanceof ShelfError) return res.status(err.status).json({ error: err.message });
    if (err instanceof StaleShelfPlanError) {
      return res.status(409).json({ error: err.message, plan: err.plan });
    }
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

shelfRouter.post("/shelf/borrow", (req, res) => {
  handle(res, () => {
    const ids = (req.body as { ids?: unknown } | undefined)?.ids;
    if (!Array.isArray(ids) || !ids.length || ids.some((id) => !Number.isInteger(id))) {
      throw new ShelfError("ids must be a list of game ids");
    }
    const newlyBorrowed = borrowGames(ids as number[]);
    return { ...shelfCounts(), newlyBorrowed };
  });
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

/** The cutoff from a request body: absent means the default three stars. */
function readMinRating(body: unknown): number {
  const value = (body as { minRating?: unknown } | undefined)?.minRating;
  if (value === undefined) return DEFAULT_MIN_RATING;
  if (!isValidMinRating(value)) {
    throw new ShelfError("minRating must be 20 to 100 in steps of 10 (1 to 5 stars)");
  }
  return value;
}

/** Whether to add unrated games: absent means yes, as before the switch existed. */
function readIncludeUnrated(body: unknown): boolean {
  const value = (body as { includeUnrated?: unknown } | undefined)?.includeUnrated;
  if (value === undefined) return true;
  if (typeof value !== "boolean") throw new ShelfError("includeUnrated must be true or false");
  return value;
}

/**
 * Fetch IGDB's whole Wii and GameCube catalogue and preview filling the shelf
 * from it. A failed or partial fetch writes nothing and holds nothing, so it
 * can simply be tried again.
 */
shelfRouter.post("/shelf/igdb/fetch", async (req, res) => {
  let minRating: number;
  let includeUnrated: boolean;
  try {
    minRating = readMinRating(req.body);
    includeUnrated = readIncludeUnrated(req.body);
  } catch (err) {
    return res.status(400).json({ error: (err as Error).message });
  }
  if (!igdbConfigured()) {
    return res.status(400).json({
      error: "Add your IGDB Client ID and Client Secret first, or paste titles instead.",
    });
  }
  let games;
  try {
    games = await fetchConsoleCatalogue();
  } catch (err) {
    return res.status(502).json({
      error: `IGDB didn't send the whole catalogue (${
        err instanceof Error ? err.message : String(err)
      }). Nothing changed; try again later, or paste titles instead.`,
    });
  }
  const catalogue = classifyCatalogue(games);
  const { id, fetchedAt } = holdCatalogue(catalogue);
  handle(res, () => ({
    fetchId: id,
    fetchedAt,
    plan: planShelfFill(catalogue, minRating, includeUnrated),
  }));
});

/** The same fetch at another cutoff, without asking IGDB again. */
shelfRouter.post("/shelf/igdb/preview", (req, res) => {
  handle(res, () => {
    const catalogue = heldCatalogue((req.body as { fetchId?: unknown })?.fetchId);
    return planShelfFill(catalogue, readMinRating(req.body), readIncludeUnrated(req.body));
  });
});

shelfRouter.post("/shelf/igdb/apply", (req, res) => {
  handle(res, () => {
    const body = (req.body ?? {}) as {
      fetchId?: unknown;
      fingerprint?: unknown;
      keepConsole?: unknown;
    };
    const catalogue = heldCatalogue(body.fetchId);
    if (typeof body.fingerprint !== "string") {
      throw new ShelfError("fingerprint is required: preview before applying");
    }
    const keep = body.keepConsole;
    if (keep !== undefined && (!Array.isArray(keep) || keep.some((k) => typeof k !== "string"))) {
      throw new ShelfError("keepConsole must be a list of keys from the preview");
    }
    const result = applyShelfFill(
      catalogue,
      readMinRating(req.body),
      body.fingerprint,
      (keep as string[] | undefined) ?? [],
      readIncludeUnrated(req.body),
    );
    return { ...result, ...shelfCounts(), removedGames: listRemoved() };
  });
});
