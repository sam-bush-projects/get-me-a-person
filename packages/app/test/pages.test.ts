import { describe, expect, it } from "vitest";
import { FORM, newCase, testApp } from "./helpers.js";

describe("email-case-loop", () => {
  it("AC-17: HTML and script in a case show as plain text on every page", async () => {
    const attack = `</textarea></title><script>alert("1")</script><b title='x'>&amp;`;
    const form = { ...FORM, company: attack, problem: attack, facts: attack };
    const c = await newCase(testApp(), form);

    for (const text of [await c.view(), await (await c.get("/")).text()]) {
      expect(text).toContain("&lt;script&gt;alert(&quot;1&quot;)&lt;/script&gt;");
      expect(text).not.toMatch(/<script|<b /);
    }
    // Read back as the browser would, the draft is exactly what was typed.
    expect(c.draft.split(attack)).toHaveLength(3);
  });
});
