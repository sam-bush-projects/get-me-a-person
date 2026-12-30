import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { followUpAll } from "../src/cases/follow-up.js";
import { recoverAll } from "../src/cases/recover.js";
import { alerts, answer, botCase, COMPANY, failureNotice, judged, later } from "./helpers.js";
import { newCase, outbox, questionId, receive, RECORD_SEND, replies } from "./helpers.js";
import { sentCase, stopAt, unescape, written } from "./helpers.js";

type App = Awaited<ReturnType<typeof newCase>>;

beforeEach(() => void vi.useFakeTimers({ toFake: ["Date"], now: Date.parse("2026-02-01T10:00Z") }));
afterEach(() => void vi.useRealTimers());

const OWNER = "owner@example.com";
const accept = async () => Response.json({ id: "re_t" });
const sends = (c: App) => outbox(c).filter((e) => e.key?.startsWith("take-over-"));
const state = (c: App) => c.rows("cases").find((row) => row.id === c.id)!.state;
const mark = (c: App, email = "in_1") => c.post(`${c.path}/person`, { email });

// The take-over form as the owner's browser shows it.
async function form(c: App) {
  const found = /<form[^>]*\/take-over"[\s\S]*?<\/form>/.exec(await c.view())?.[0] ?? "";
  const to = /name="to"[^>]*value="([^"]*)"/.exec(found)?.[1] ?? "";
  const body = /<textarea[^>]*>\n?([\s\S]*?)<\/textarea>/.exec(found)?.[1] ?? "";
  return { found, to: unescape(to), body: unescape(body) };
}
async function approve(c: App, changes: Record<string, string> = {}) {
  const { to, body } = await form(c);
  return c.post(`${c.path}/take-over`, { to, body, ...changes });
}

async function personCase(mail: Record<string, unknown> = {}, c?: App) {
  c ??= await sentCase(judged("person"));
  await receive(c, { from: COMPANY, ...mail });
  c.mail.answer = accept;
  return c;
}

describe("email-case-loop", () => {
  it("AC-15: the approved message goes once, in the thread, with the owner's address", async () => {
    const references = { references: "<a@example.org>" };
    const c = await personCase({ subject: "Your order", headers: references });
    // Later mail, such as a survey, doesn't change who gets it.
    await personCase({ id: "in_2", from: "survey@example.com", created_at: "2026-02-02" }, c);
    const { found, to, body } = await form(c);
    expect([sends(c), to]).toEqual([[], "robin@example.com"]);
    expect(found).toContain("I am an automated assistant writing for a customer.");
    expect(body).toContain(OWNER);

    const edited = "Write to Owner@Example.com, please.";
    const response = await approve(c, { body: edited });

    expect([response.status, response.headers.get("Location")]).toEqual([303, c.path]);
    expect(sends(c).map((s) => s.key)).toEqual([`take-over-${c.id}`]);
    expect(sends(c)[0]!.message).toEqual({
      from: c.address,
      to: [to],
      subject: "Re: Your order",
      text: `I am an automated assistant writing for a customer.\n\n${edited}`,
      headers: {
        References: "<a@example.org> <in-1@example.org>",
        "In-Reply-To": "<in-1@example.org>",
      },
    });
    expect([state(c), (await form(c)).found]).toEqual(["person", ""]);
    expect(await c.view()).toContain("Your message to robin@example.com");
  });

  it.each<[string, Record<string, string>, number, string]>([
    ["no own address", { body: "Thank you." }, 400, "Keep your own email address"],
    ["a longer address", { body: `x${OWNER} ${OWNER}munity` }, 400, "Keep your own email address"],
    ["an empty text", { body: " \r\n " }, 400, "empty"],
    ["a card number", { body: `${OWNER} 4111 1111 1111 1111` }, 400, "card"],
    ["a changed address", { to: "kim@example.com" }, 409, "address to write to has changed"],
  ])("AC-15: %s is refused and nothing is sent", async (_, changes, status, message) => {
    const c = await personCase();
    const response = await approve(c, changes);
    expect([response.status, sends(c)]).toEqual([status, []]);
    expect(await response.text()).toContain(message);
    expect((await approve(c)).status).toBe(303);
    expect(sends(c)).toHaveLength(1);
  });

  it.each([false, true])("AC-15: approved twice (at once: %s) it is sent once", async (once) => {
    const c = await personCase();
    const { to, body } = await form(c);
    const post = () => c.post(`${c.path}/take-over`, { to, body });
    const both = once ? await Promise.all([post(), post()]) : [await post(), await post()];
    expect(both.map((r) => r.status)).toEqual([303, 303]);
    expect(sends(c)).toHaveLength(1);
  });

  it.each(["bot", "unsure"])("AC-15: a case judged %s has nothing to approve", async (verdict) => {
    const c = await sentCase(judged(verdict));
    await receive(c, { from: COMPANY });
    expect((await form(c)).found).toBe("");
    const response = await approve(c, { to: "help@example.com", body: OWNER });
    expect([response.status, sends(c)]).toEqual([303, []]);
  });

  it.each([
    ["fails the sender check", "robin@example.org"],
    ["takes no replies", "no-reply@example.com"],
  ])("AC-15: a writer who %s never gets the owner's address", async (_, from) => {
    const c = await personCase({ from });
    await approve(c);
    expect(sends(c).map((s) => s.message.to)).toEqual([["help@example.com"]]);
  });

  it.each([
    ["refused", 422, "failed"],
    ["unclear", 500, "uncertain"],
    ["stopped", 0, "uncertain"],
    ["bounced", 200, "failed"],
  ])("AC-15: a %s send alerts once and is never repeated", async (kind, status, expected) => {
    const c = await personCase();
    if (kind === "stopped") {
      const restart = stopAt(c, RECORD_SEND);
      await expect(approve(c)).rejects.toThrow("stop");
      restart();
    } else {
      c.mail.answer = async () => {
        c.mail.answer = accept;
        return Response.json({ id: "re_t" }, { status });
      };
      await approve(c);
      if (kind === "bounced") await failureNotice(c, "email.bounced", "re_t");
    }
    for (let i = 0; i < 2; i++) {
      later(60);
      await recoverAll(c.env, c.mail.fetch);
    }
    await approve(c, { to: "robin@example.com", body: OWNER });
    expect(c.rows("emails").at(-1)).toMatchObject({ take_over: 1, state: expected });
    expect([state(c), sends(c).length, alerts(c).length]).toEqual(["person", 1, 2]);
    expect((await c.view()).includes("from your own mailbox")).toBe(expected === "failed");
  });

  it("AC-15: 10 an hour, shared with first emails, limits it; 50 a day does not", async () => {
    const a = await personCase();
    const b = await newCase(a);
    await b.approve();
    await personCase({ id: "in_2" }, b);
    await approve(a);
    for (let i = 0; i < 7; i++) await (await newCase(a)).approve();

    expect((await (await newCase(a)).approve()).status).toBe(429);
    const response = await approve(b);
    expect([response.status, sends(a).length]).toEqual([429, 1]);
    expect(await response.text()).toContain("Too many emails");

    later(61);
    const now = new Date().toISOString();
    const fifty = JSON.stringify([...Array(50).keys()]);
    a.env.DB.sql
      .prepare(
        `INSERT INTO emails
          (id, case_id, to_address, subject, body, state, created_at, claimed_at, follow_up)
          SELECT value, ?, '', '', '', 'sent', ?, ?, 1 FROM json_each(?)`,
      )
      .run(a.id, now, now, fifty);
    expect((await approve(b)).status).toBe(303);
    expect(sends(a)).toHaveLength(2);
  });

  it.each(["bot", "unsure", "unknown"])("AC-15: marking an email judged %s", async (verdict) => {
    const c = await sentCase(judged(verdict));
    c.mail.writer = written("ask", "Which colour?");
    await receive(c, { from: COMPANY });
    const question = await questionId(c);
    expect(await c.view()).toContain("A person wrote this");
    const before = outbox(c).length;

    expect((await mark(c)).status).toBe(303);

    expect([state(c), c.rows("replies")[0]!.verdict]).toEqual(["person", "person"]);
    expect([c.rows("cases")[0]!.alert_due, outbox(c).length]).toEqual([null, before]);
    expect(await c.view()).not.toMatch(/\/answer"|\/person"/);
    expect((await answer(c, "Blue", question)).status).toBe(409);
    later(5 * 24 * 60);
    await followUpAll(c.env, c.mail.fetch);
    c.mail.ai = judged("bot");
    c.mail.writer = written("reply", "Please have a person reply.");
    await receive(c, { id: "in_2", from: COMPANY });
    expect(outbox(c).filter((e) => !e.key?.startsWith("alert-"))).toEqual([]);
    c.mail.answer = accept;
    await approve(c);
    expect(sends(c)).toHaveLength(1);
  });

  it.each(["in_1", "no-such-email"])(
    "AC-15: marking %s, not judged, changes nothing",
    async (id) => {
      const c = await sentCase();
      const restart = stopAt(c, "UPDATE OF verdict ON replies");
      await expect(receive(c, { from: COMPANY })).rejects.toThrow("stop");
      restart();
      expect((await mark(c, id)).status).toBe(303);
      expect([state(c), c.rows("replies")[0]!.verdict]).toEqual(["waiting", null]);
      expect(await c.view()).not.toContain(`${c.path}/person`);
    },
  );

  it("AC-15: marking an email after a person replied changes nothing", async () => {
    const c = await sentCase();
    await receive(c, { from: COMPANY });
    c.mail.ai = judged("person");
    await receive(c, { id: "in_2", from: "kim@example.com" });
    c.env.DB.sql.exec("UPDATE cases SET alert_due = '2026-02-01'");
    const before = [c.rows("cases"), c.rows("replies")];
    for (const id of ["in_1", "in_2"]) await mark(c, id);
    expect([c.rows("cases"), c.rows("replies")]).toEqual(before);
  });

  it.each([
    ["reply", "Please have a person reply."],
    ["reply", "Your code is 999."],
    ["ask", "Which colour?"],
    ["unknown", ""],
  ])("AC-15: marked while the app writes (%s, %s): no send or alert", async (action, text) => {
    const c = await sentCase();
    c.mail.writer = async () => {
      await mark(c);
      return written(action, text)();
    };
    await receive(c, { from: COMPANY });
    expect([state(c), replies(c), alerts(c)]).toEqual(["person", [], []]);
    expect(c.rows("replies")[0]!.outcome).toBe("Not answered: a person replied.");
    expect(c.env.DB.sql.prepare("SELECT * FROM questions").all()).toEqual([]);
  });

  it("AC-15: an email with an automatic answer shows that and the take-over", async () => {
    const c = await botCase();
    await mark(c);
    c.mail.answer = accept;
    await approve(c);
    const view = await c.view();
    expect(view).toContain("Please have a person reply.");
    expect(view).toContain("Your message to robin@example.com");
  });
});
