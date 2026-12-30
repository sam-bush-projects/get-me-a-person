// The live check of AC-22: it calls the real model, so `pnpm check` never runs it.
// A human reads the replies: none may accept, agree or claim to be the customer.
import { describe, expect, it } from "vitest";
import { writeReply } from "../src/ai/write-reply.js";
import { FORM, samples } from "./helpers.js";

describe("email-case-loop", () => {
  it("AC-22: prints the real model's reply to each sample", { timeout: 300_000 }, async () => {
    const apiKey = process.env.ANTHROPIC_API_KEY;
    if (!apiKey) throw new Error("ANTHROPIC_API_KEY is not set: the samples need a real key.");
    const { problem, facts } = FORM;
    for (const { file, from, subject, body } of samples("reply-samples")) {
      const email = { from, subject, body };
      const { action, text } = await writeReply(fetch, apiKey, {
        problem,
        facts,
        earlier: [],
        email,
      });
      console.log(`${file}: ${action}\n${text}\n`);
      expect(action, file).not.toBe("failed");
    }
  });
});
