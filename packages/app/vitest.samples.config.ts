import { defineConfig } from "vitest/config";

// The live check of AC-19: it calls the real model, so there is no network guard.
export default defineConfig({ test: { include: ["test/samples.int.test.ts"] } });
