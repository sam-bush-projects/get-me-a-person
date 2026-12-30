import { describe, expect, it } from "vitest";
import { FORM, judged, newCase, receive, sentCase, testApp } from "./helpers.js";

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

  it("AC-17: HTML in a reply's sender, subject and body shows as plain text", async () => {
    const attack = `</textarea><script>alert("1")</script><b title='x'>`;
    const c = await newCase();
    const fields = { from: `${attack} <robin@example.org>`, subject: attack };

    // The second body is HTML that decodes to markup.
    const html = `<p>${attack.replaceAll("<", "&lt;")}</p>`;

    expect((await receive(c, { ...fields, text: attack })).status).toBe(200);
    expect((await receive(c, { ...fields, id: "in_2", text: null, html })).status).toBe(200);

    const view = await c.view();
    expect(view).not.toMatch(/<script|<b /);
    expect(view.split("&lt;script&gt;alert(&quot;1&quot;)&lt;/script&gt;")).toHaveLength(7);
  });

  it("AC-17: HTML in the subject and address of the take-over message shows as plain text", async () => {
    const c = await sentCase(judged("person"));
    const subject = `"><script>alert(1)</script>`;
    await receive(c, { from: "o'neil&co@example.com", subject });

    const [form] = /<form[^>]*\/take-over"[\s\S]*?<\/form>/.exec(await c.view()) ?? [""];

    expect(form).toContain("o&#39;neil&amp;co@example.com");
    expect(form).toContain("&quot;&gt;&lt;script&gt;alert(1)&lt;/script&gt;");
    expect(form).not.toContain("<script");
  });

  it("AC-17: HTML in the company of a closed case shows as plain text", async () => {
    const attack = `<script>alert("1")</script>`;
    const c = await newCase(testApp(), { ...FORM, company: attack });
    await c.post(`${c.path}/close`, { confirm: "yes" });

    const home = await (await c.get("/")).text();

    expect(home).toContain("Closed cases");
    expect(home).toContain("&lt;script&gt;alert(&quot;1&quot;)&lt;/script&gt;");
    expect(home).not.toContain("<script");
  });
});
