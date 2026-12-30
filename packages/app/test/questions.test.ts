import { describe, expect, it } from "vitest";
import { aiAnswer, alerts, answer, botCase, COMPANY, FORM, incoming } from "./helpers.js";
import { judged, postNotice, questionId, receive, replies, sentCase, written } from "./helpers.js";

type App = Awaited<ReturnType<typeof botCase>>;

const QUESTION = "What is your <postcode>?";
const REPLY = "Please have a person reply.";
const facts = (c: App) => c.rows("cases")[0]!.facts;
const state = (c: App) => c.rows("cases")[0]!.state;
const writerInput = (c: App) =>
  JSON.parse(JSON.parse(c.mail.writerCalls.at(-1)!.init.body as string).messages[0].content);

// A case waiting for the owner's answer. The writer replies from then on.
async function askedCase(question = QUESTION, reply = REPLY) {
  const c = await botCase(written("ask", question));
  c.mail.writer = written("reply", reply);
  return c;
}

async function unsureCase() {
  const c = await sentCase(judged("unsure"));
  c.mail.writer = written("reply", REPLY);
  await receive(c, { from: COMPANY });
  return c;
}

describe("email-case-loop", () => {
  it.each<[string, () => Promise<App>, string]>([
    [
      "an unsure email",
      unsureCase,
      "If a person wrote this, answer them yourself. The case page has a button",
    ],
    ["a writer's question", askedCase, QUESTION],
  ])("AC-10: %s asks the owner, and the answer goes on", async (_, start, question) => {
    const c = await start();
    expect([replies(c), alerts(c).length, state(c)]).toEqual([[], 1, "needs_you"]);
    expect(alerts(c)[0]!.message.text).toContain(question);
    const view = await c.view();
    expect(view).toContain(`action="${c.path}/answer"`);
    expect(view).toContain(question.replace("<", "&lt;").replace(">", "&gt;"));
    expect(view).not.toContain("<postcode>");
    expect(view).toMatch(/password/i);

    const response = await answer(c, "ZZ9 9ZZ");

    expect([response.status, response.headers.get("Location")]).toEqual([303, c.path]);
    expect(facts(c)).toBe(`${FORM.facts}\nZZ9 9ZZ`);
    expect(replies(c).map((r) => r.key)).toEqual([`reply-${c.id}-in_1`]);
    expect([state(c), alerts(c).length]).toEqual(["waiting", 1]);
    expect(writerInput(c).facts).toBe(facts(c));
    const [given] = writerInput(c).answered;
    expect(given).toEqual({ question: expect.stringContaining(question), answer: "ZZ9 9ZZ" });
    expect(await c.view()).not.toContain(`${c.path}/answer`);
  });

  it.each([
    ["answer", "BK-7781", 1, "waiting"],
    ["question", "yes", 0, "needs_you"],
  ])("AC-10: a detail only in the %s: reply check", async (_, text, sent, expected) => {
    const question = text === "yes" ? "Is your reference BK-7781?" : "Your reference?";
    const c = await askedCase(question, "My reference is BK-7781.");
    expect((await answer(c, text)).status).toBe(303);
    expect([replies(c).length, state(c)]).toEqual([sent, expected]);
  });

  it.each([false, true])("AC-10: an answer sent twice (at once: %s) replies once", async (once) => {
    const c = await askedCase();
    const id = await questionId(c);
    const post = () => answer(c, "ZZ9 9ZZ", id);
    const both = once ? await Promise.all([post(), post()]) : [await post(), await post()];
    expect(both.map((r) => r.status)).toEqual([303, 303]);
    expect([replies(c).length, facts(c)]).toEqual([1, `${FORM.facts}\nZZ9 9ZZ`]);
  });

  it("AC-10: a second question about the same email is alerted and can be answered", async () => {
    const c = await askedCase();
    const first = await questionId(c);
    c.mail.writer = written("ask", "Which colour?");
    await answer(c, "ZZ9 9ZZ");
    expect(new Set(alerts(c).map((a) => a.key)).size).toBe(2);
    expect(await questionId(c)).not.toBe(first);
    c.mail.writer = written("reply", REPLY);
    expect((await answer(c, "Blue")).status).toBe(303);
    expect([replies(c).length, state(c)]).toEqual([1, "waiting"]);
  });

  it.each<[string, (c: App) => Promise<unknown>]>([
    [
      "a newer question",
      async (c) => {
        c.mail.writer = written("ask", "Which colour?");
        await receive(c, { id: "in_2", from: COMPANY });
      },
    ],
    [
      "another email the AI can't check",
      async (c) => {
        c.mail.ai = judged("unknown");
        await receive(c, { id: "in_2", from: COMPANY });
      },
    ],
    [
      "another email that wants the owner's address",
      async (c) => {
        c.mail.ai = judged("bot", "A summary.", true);
        await receive(c, { id: "in_2", from: COMPANY });
      },
    ],
    ["Go on waiting", (c) => c.post(`${c.path}/wait`, {})],
    [
      "a person's reply",
      async (c) => {
        c.mail.ai = judged("person");
        await postNotice(c, incoming(c, { id: "in_2", from: COMPANY }));
      },
    ],
  ])("AC-10: after %s the old question takes no answer", async (_, then) => {
    const c = await askedCase();
    const id = await questionId(c);
    await then(c);

    const response = await answer(c, "ZZ9 9ZZ", id);

    expect(response.status).toBe(409);
    expect(await response.text()).toContain("no longer open");
    expect([facts(c), replies(c)]).toEqual([FORM.facts, []]);
    expect(await c.view()).not.toContain(id);
  });

  it("AC-10: the answer goes to the bot email that came last, not to the one that asked", async () => {
    const c = await askedCase();
    const later = { from: "Kim <kim@example.com>", text: "LATER", created_at: "2026-02-02" };
    await receive(c, { id: "in_2", ...later });
    expect([replies(c), alerts(c).length]).toEqual([[], 1]);
    const outcomes = () => c.rows("replies").map((r) => r.outcome);
    let during: unknown[] = [];
    c.mail.writer = () => {
      during = outcomes();
      return written("reply", REPLY)();
    };

    await answer(c, "ZZ9 9ZZ");

    expect(during).toEqual(["Taken up with a later email.", null]); // found if handling stops
    expect(replies(c).map((r) => [r.key, r.message.to])).toEqual([
      [`reply-${c.id}-in_2`, ["kim@example.com"]],
    ]);
    expect(writerInput(c).email.body).toBe("LATER");
    expect(outcomes()).toEqual(["Taken up with a later email.", "Answered below."]);
  });

  it("AC-10: of two held bot emails the last one is answered", async () => {
    const c = await askedCase();
    await receive(c, { id: "in_2", from: COMPANY, created_at: "2026-02-02" });
    await receive(c, { id: "in_3", from: COMPANY, created_at: "2026-02-03" });
    await answer(c, "ZZ9 9ZZ");
    expect(replies(c).map((r) => r.key)).toEqual([`reply-${c.id}-in_3`]);
  });

  it("AC-10: a held email older than the one that asked is not answered instead", async () => {
    const c = await askedCase();
    await receive(c, { id: "in_0", from: COMPANY, created_at: "2026-01-01" });
    await answer(c, "ZZ9 9ZZ");
    expect(replies(c).map((r) => r.key)).toEqual([`reply-${c.id}-in_1`]);
  });

  it("AC-10: an empty answer gets 400 and the question stays open", async () => {
    const c = await askedCase();
    const id = await questionId(c);
    expect((await answer(c, " \r\n ")).status).toBe(400);
    expect([facts(c), replies(c), await questionId(c)]).toEqual([FORM.facts, [], id]);
  });

  it.each([
    ["bot", "needs_you"],
    ["unsure", "needs_you"],
    ["person", "person"],
  ])("AC-23: own address asked, judged %s: a ready message", async (verdict, expected) => {
    const c = await sentCase(judged(verdict, "A summary.", true));
    await receive(c, { from: COMPANY });

    const schema = JSON.parse(c.mail.aiCalls[0]!.init.body as string).output_config.format.schema;
    expect(schema.required).toContain("own_address");
    expect([c.mail.writerCalls, replies(c), alerts(c).length]).toEqual([[], [], 1]);
    expect(state(c)).toBe(expected);
    const [ready] = alerts(c)[0]!.message.text!.split("The company's email:");
    const view = await c.view();
    for (const part of [FORM.problem, FORM.facts, FORM.support_address]) {
      expect(ready).toContain(part);
      expect(view.split(part).length, part).toBeGreaterThan(2); // the case's own, and the message
    }
    expect(ready).not.toContain("robin@");
    expect(view).not.toContain(`${c.path}/answer`);
  });

  it("AC-23: a failed verdict has no ready message", async () => {
    const answered = JSON.stringify({ summary: "S.", verdict: "bot", own_address: true });
    const c = await sentCase(aiAnswer(answered, "refusal"));
    await receive(c, { from: COMPANY });
    expect((await c.view()).split(FORM.problem)).toHaveLength(2);
  });
});
