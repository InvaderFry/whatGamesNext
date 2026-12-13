import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    // Anything a test writes to disk (a restore's recovery file, say) lands in
    // a throwaway folder rather than the real data/.
    setupFiles: ["./src/test-setup.ts"],
  },
});
