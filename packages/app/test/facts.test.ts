import { describe, expect, it } from "vitest";
import { answer, botCase, FORM, newCase, questionId, receive, replies } from "./helpers.js";
import { COMPANY, testApp, written } from "./helpers.js";

const CARD = "4111 1111 1111 1111";
const SSN = "078-05-1120";
const ORDER = "Order 4111 1111 1111 1112"; // fails the Luhn check

describe("email-case-loop", () => {
  it.each([
    [CARD, 400, 0],
    [SSN, 400, 0],
    [ORDER, 303, 1],
  ])("AC-11: a new case with the fact %s gets %i", async (facts, status, saved) => {
    const app = testApp();
    expect((await app.post("/cases", { ...FORM, facts })).status).toBe(status);
    expect(app.rows("cases")).toHaveLength(saved);
  });

  it.each([
    ["a card number", FORM.facts, CARD],
    ["a Social Security number", FORM.facts, SSN],
    ["a card number split with the facts", "Card 4111 1111", "1111 1111"],
    ["a Social Security number split with the facts", "Number 078-05", "1120"],
  ])("AC-11: an answer with %s is refused", async (_, facts, text) => {
    const c = await newCase(testApp(), { ...FORM, facts });
    await c.approve();
    c.mail.writer = written("ask", "What else?");
    await receive(c, { from: COMPANY });
    const id = await questionId(c);
    const calls = c.mail.calls.length;

    const response = await answer(c, text);

    expect(response.status).toBe(400);
    expect(await response.text()).toContain("card and Social Security numbers");
    expect(c.rows("cases")[0]!.facts).toBe(facts);
    expect([c.mail.calls.length, c.mail.writerCalls.length]).toEqual([calls, 1]);
    expect(await questionId(c)).toBe(id);
  });

  it("AC-11: an order number is accepted as an answer", async () => {
    const c = await botCase(written("ask", "What is the order number?"));
    c.mail.writer = written("reply", "Please have a person reply.");
    expect((await answer(c, ORDER)).status).toBe(303);
    expect(c.rows("cases")[0]!.facts).toContain(ORDER);
    expect(replies(c)).toHaveLength(1);
  });
});
