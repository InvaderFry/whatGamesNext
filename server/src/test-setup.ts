import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { env } from "./env.js";

// One folder per test file. The database itself is in-memory in tests; this is
// for the files the app writes next to it.
env.dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "whatgamesnext-test-"));
