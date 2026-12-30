// The live check of AC-19: it calls the real model, so `pnpm check` never runs it.
import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { judge } from "../src/ai/judge.js";

const SAMPLES = new URL("./fixtures/samples/", import.meta.url);

interface Sample {
  from: string;
  subject: string;
  body: string;
  expected: "person" | "bot" | "unsure";
}

describe("email-case-loop", () => {
  it("AC-19: the real model judges the samples well enough", { timeout: 300_000 }, async () => {
    const apiKey = process.env.ANTHROPIC_API_KEY;
    if (!apiKey) throw new Error("ANTHROPIC_API_KEY is not set: the samples need a real key.");
    const files = readdirSync(SAMPLES).filter((file) => file.endsWith(".json"));
    expect(files).toHaveLength(8);

    let right = 0;
    const personAsBot: string[] = [];
    for (const file of files.sort()) {
      const text = readFileSync(new URL(file, SAMPLES), "utf8");
      const { from, subject, body, expected } = JSON.parse(text) as Sample;
      const { verdict, note } = await judge(fetch, apiKey, { from_address: from, subject, body });
      console.log(`${file}: expected ${expected}, got ${verdict} (${note})`);
      if (verdict === expected) right++;
      if (expected === "person" && verdict === "bot") personAsBot.push(file);
    }

    expect(personAsBot).toEqual([]);
    expect(right).toBeGreaterThanOrEqual(7);
  });
});
