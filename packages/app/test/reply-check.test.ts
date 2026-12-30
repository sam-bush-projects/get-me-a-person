import { describe, expect, it } from "vitest";
import { alerts, botCase, COMPANY, receive, replies, written } from "./helpers.js";

const SOURCES = [
  "My order never arrived.",
  "Order 1234-5678, paid £40.50 on 12/03/2026. I am jo@example.com: https://example.com/t?id=9",
  "Mary-doe@example.com, https://www.my-shop.example/faq, ticket T-48213",
  "4111 1111 1111 1111", // a test card number: blocked even when a source holds it
];
const unknown = async (reply: string) =>
  (await import("../src/cases/reply-check.js")).unknownDetails(reply, SOURCES).length;

describe("email-case-loop", () => {
  it.each([
    "Please have a person look into my order. Thank you.",
    "The order number is 1234-5678.",
    "I paid £40.50, that is 40.50, on 12/03/2026 (in 2026).",
    "My ticket 48213 is on www.my-shop.example.",
    "Write to JO@example.com, or see <https://example.com/t?id=9>.",
    "The order is １２３４-56\u200b78.",
  ])("AC-8: passes a reply using given details: %s", async (reply) => {
    expect(await unknown(reply)).toBe(0);
  });

  it.each([
    "The order number is 1234-5679.",
    "I paid £45.",
    "I paid $40.50.",
    "Write to sam@example.net.",
    "See www.example.net for details.",
    "See https://example.com/other",
    "See shop.example.", // the end of a longer one
    "Write to doe@example.com.",
    "Write to o'jo@example.com.",
    "Write to _jo@example.com.",
    "See https://example.com/t?id=9,x",
    "My card is 4111 1111 1111 1111.",
  ])("AC-8: blocks a reply with an unknown detail: %s", async (reply) => {
    expect(await unknown(reply)).toBeGreaterThan(0);
  });

  it("AC-8: a blocked reply is not sent and the case needs you", async () => {
    const c = await botCase(written("reply", "Please refund 99.00 today."));
    expect([replies(c), alerts(c).length]).toEqual([[], 1]);
    expect(c.rows("cases")[0]!.state).toBe("needs_you");
    expect(c.rows("replies")[0]!.outcome).toMatch(/detail/);
    expect(c.rows("emails")).toHaveLength(1);
  });

  it("AC-8: a detail from the company's own email may be repeated", async () => {
    const reply = written("reply", "My ticket is T-48213.");
    const c = await botCase(reply, { text: "Your ticket is T-48213." });
    expect(replies(c)).toHaveLength(1);
  });

  it("AC-8: an email that fails the sender check is not a source", async () => {
    const from = "eve@example.net";
    const c = await botCase(written("reply", "Noted."), { from, text: "Use REF-9931." });
    await c.post(`${c.path}/wait`, {});
    c.mail.writer = written("reply", "My reference is REF-9931.");
    await receive(c, { id: "in_2", from: COMPANY });
    expect(c.rows("replies")[1]!.outcome).toMatch(/detail/);
    expect(replies(c)).toEqual([]);
    expect(c.mail.writerCalls[1]!.init.body).not.toContain("Use REF-9931.");
  });
});
