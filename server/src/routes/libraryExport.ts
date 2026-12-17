import { Router } from "express";
import { exportLibrary, toLibraryCsv, toLibraryMarkdown } from "../lib/libraryExport.js";
import { coopWays } from "../lib/playModes.js";

/**
 * The Friends file's version; web/src/comparison.ts reads it. 2 adds `coop`,
 * the online and local co-op split, beside the labels it came from. Files
 * without a version still load: the reader works the split out from `tags`.
 */
export const FRIENDS_FILE_VERSION = 2;

export const libraryExportRouter = Router();

/**
 * GET /api/library-export?format=csv|md|json&unfinished=1&notes=1&download=1
 *
 * `download=1` makes the browser save it as a file; without it the text comes
 * back inline, which is how "Copy for AI" reads it onto the clipboard.
 */
libraryExportRouter.get("/library-export", (req, res) => {
  const format = String(req.query.format ?? "csv");
  if (!["csv", "md", "json"].includes(format)) {
    return res.status(400).json({ error: "format must be csv, md or json" });
  }
  const comparison = req.query.comparison === "1";
  if (comparison && format !== "json")
    return res.status(400).json({ error: "Comparison files use JSON" });
  const data = exportLibrary({
    unfinishedOnly: req.query.unfinished === "1",
    // Opt-in: the file is for someone else, and notes can be personal.
    includeNotes: !comparison && req.query.notes === "1",
  });
  if (req.query.download === "1") {
    const date = new Date().toISOString().slice(0, 10);
    res.setHeader(
      "Content-Disposition",
      `attachment; filename="whatgamesnext-${comparison ? "friends" : "library"}-${date}.${format}"`,
    );
  }
  if (comparison) {
    // Allowlist what leaves the library so new personal fields stay private by default.
    const games = data.games.map(
      ({ title, store, steam_appid, epic_app_name, release_year, play_modes }) => ({
        title,
        store,
        steam_appid,
        epic_app_name,
        release_year,
        // Your play-mode corrections included (lib/overrides.ts).
        tags: play_modes,
        coop: coopWays(play_modes),
      }),
    );
    res.set("Cache-Control", "no-store");
    return res.json({ kind: data.kind, version: FRIENDS_FILE_VERSION, games });
  }
  if (format === "csv") return res.type("text/csv").send(toLibraryCsv(data));
  if (format === "md") return res.type("text/markdown").send(toLibraryMarkdown(data));
  res.type("application/json").send(JSON.stringify(data, null, 2));
});
