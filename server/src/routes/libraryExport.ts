import { Router } from "express";
import { exportLibrary, toLibraryCsv, toLibraryMarkdown } from "../lib/libraryExport.js";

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
  const data = exportLibrary({
    unfinishedOnly: req.query.unfinished === "1",
    // Opt-in: the file is for someone else, and notes can be personal.
    includeNotes: req.query.notes === "1",
  });
  if (req.query.download === "1") {
    const date = new Date().toISOString().slice(0, 10);
    res.setHeader(
      "Content-Disposition",
      `attachment; filename="whatgamesnext-library-${date}.${format}"`,
    );
  }
  if (format === "csv") return res.type("text/csv").send(toLibraryCsv(data));
  if (format === "md") return res.type("text/markdown").send(toLibraryMarkdown(data));
  res.type("application/json").send(JSON.stringify(data, null, 2));
});
