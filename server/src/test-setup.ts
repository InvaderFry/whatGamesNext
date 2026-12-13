import { useTempDataDir } from "./test-data-dir.js";

// The default for every server test file. Files that write to disk also call
// this themselves, so they stay safe when this setup file isn't loaded.
useTempDataDir();
