import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { env } from "./env.js";

/**
 * Point the app's data folder at a fresh temporary one, and return it.
 *
 * Called at the top of any test file that makes the app write a file (a
 * restore's recovery file, say), not only from the Vitest setup file: run
 * Vitest from the repository root and server/vitest.config.ts isn't read, so
 * a test relying on it alone would write into, or clean up, the real data/.
 */
export function useTempDataDir(): string {
  env.dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "whatgamesnext-test-"));
  return env.dataDir;
}
