import { defineConfig } from "vitest/config";

// AC-19 and AC-22 call the real model, so there is no network guard.
export default defineConfig({
  test: { include: ["test/samples.live.ts", "test/replies.live.ts"] },
});
