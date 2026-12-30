import { defineConfig } from "vitest/config";

// AC-19 calls the real model, so there is no network guard.
export default defineConfig({ test: { include: ["test/samples.int.test.ts"] } });
