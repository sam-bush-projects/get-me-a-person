import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { timeTaken } from "../src/cases/domain.js";
import { recoverAll } from "../src/cases/recover.js";
import { aboutToSend, alerts, answer, botCase, COMPANY, failureNotice } from "./helpers.js";
import { FORM, incoming } from "./helpers.js";
import { judged, later, newCase, postNotice, receive, RECORD_SEND, replies } from "./helpers.js";
import { sentCase, stopAt, testApp, written } from "./helpers.js";

type App = Awaited<ReturnType<typeof newCase>>;

beforeEach(() => void vi.useFakeTimers({ toFake: ["Date"], now: Date.parse("2026-02-01T10:00Z") }));
afterEach(() => void vi.useRealTimers());

const close = (c: App, fields: Record<string, string> = { confirm: "yes" }) =>
  c.post(`${c.path}/close`, fields);
const home = async (c: App) => (await c.get("/")).text();
const all = (c: Pick<App, "env">, table: string) =>
  c.env.DB.sql.prepare(`SELECT * FROM ${table}`).all() as Record<string, unknown>[];
const dump = (c: App) =>
  JSON.stringify(
    c.env.DB.sql
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table'")
      .all()
      .map(({ name }) => [name, all(c, name as string)]),
  );
const CASE_TABLES = ["cases", "emails", "replies", "questions"];
const left = (c: App) => CASE_TABLES.flatMap((table) => all(c, table));

// A first email, an automatic answer, a question and its answer, a person's replies, a take-over.
async function busy(c?: App) {
  c ??= await newCase();
  await c.approve();
  c.mail.ai = judged("bot");
  c.mail.writer = written("reply", "Please have a person reply.");
  await receive(c, { from: COMPANY });
  c.mail.writer = written("ask", "Which colour?");
  await receive(c, { id: "in_2", from: COMPANY });
  c.mail.writer = written("none");
  await answer(c, "Ultramarine");
  c.mail.ai = judged("person");
  await receive(c, { id: "in_3", from: COMPANY, created_at: "2026-02-01T12:00:00.000Z" });
  await receive(c, { id: "in_4", from: COMPANY, created_at: "2026-02-01T15:00:00.000Z" });
  c.mail.answer = async () => Response.json({ id: "re_t" });
  const body = "Write to owner@example.com.";
  await c.post(`${c.path}/take-over`, { to: "robin@example.com", body });
  return c;
}

describe("email-case-loop", () => {
  it("AC-16: closing keeps the outcome and deletes the emails, facts and addresses", async () => {
    const c = await busy();
    expect(await home(c)).not.toContain("Closed cases");
    for (const table of CASE_TABLES) expect(all(c, table), table).not.toEqual([]);
    later(5 * 24 * 60);

    const response = await close(c);

    expect([response.status, response.headers.get("Location")]).toEqual([303, "/"]);
    expect(left(c)).toEqual([]);
    const gone = [FORM.support_address, c.address, FORM.problem, "1234-5678", "robin@"];
    gone.push("We are looking", "have a person", "Which colour", "Ultramarine");
    for (const text of gone) expect(dump(c), text).not.toContain(text);
    expect(all(c, "closed_cases")).toEqual([
      {
        id: c.id,
        company: FORM.company,
        opened_at: "2026-02-01T10:00:00.000Z",
        ended_at: "2026-02-01T12:00:00.000Z",
        result: "person",
        replies: 1,
      },
    ]);
    // Sends older than a day no longer count against any limit.
    expect(all(c, "closed_sends")).toEqual([]);
    const list = await home(c);
    const shown = ["Closed cases", FORM.company, "A person replied.", "2 hours"];
    for (const text of [...shown, "1 automatic reply"]) expect(list).toContain(text);
    expect((await c.get(c.path)).status).toBe(404);
  });

  it("AC-16: another case is untouched", async () => {
    const a = await busy();
    const b = await busy(await newCase(a));
    const of = (id: string) =>
      CASE_TABLES.map((t) => all(a, t).filter((r) => (t === "cases" ? r.id : r.case_id) === id));
    const before = of(b.id);

    await close(a);

    expect([of(b.id), of(a.id).flat()]).toEqual([before, []]);
    const approved = all(a, "closed_sends").map((s) => s.approved);
    expect(approved.sort()).toEqual([0, 1, 1]);
  });

  it.each([
    ["draft", "Nothing was sent."],
    ["waiting", "No person replied."],
    ["needs_you", "No person replied."],
    ["stuck", "No person replied."],
    ["person", "A person replied."],
  ])("AC-16: a %s case can be closed", async (state, result) => {
    const c = state === "draft" ? await newCase() : await sentCase();
    c.env.DB.sql.prepare("UPDATE cases SET state = ?").run(state);
    later(3 * 24 * 60);
    expect((await close(c)).status).toBe(303);
    const ended_at = "2026-02-04T10:00:00.000Z";
    expect(all(c, "closed_cases")).toMatchObject([{ result: state, ended_at }]);
    expect(await home(c)).toContain(result);
    expect(await home(c)).toContain("3 days");
  });

  it.each([
    ["failed", "0 automatic replies"],
    ["uncertain", "1 automatic reply"],
    ["sent", "1 automatic reply"],
  ])("AC-16: a %s answer gives %s", async (state, count) => {
    const c = await botCase();
    c.env.DB.sql.prepare("UPDATE emails SET state = ? WHERE answers IS NOT NULL").run(state);
    await close(c);
    expect(await home(c)).toContain(count);
  });

  it.each([
    [0, "under an hour"],
    [59, "under an hour"],
    [60, "1 hour"],
    [119, "1 hour"],
    [120, "2 hours"],
    [48 * 60 - 1, "47 hours"],
    [48 * 60, "2 days"],
    [72 * 60 - 1, "2 days"],
  ])("AC-16: %i minutes is shown as %s", (minutes, shown) => {
    const to = new Date(Date.now() + minutes * 60_000).toISOString();
    expect(timeTaken(new Date().toISOString(), to)).toBe(shown);
  });

  it("AC-16: without the tick nothing changes, and the page says what stays", async () => {
    const c = await botCase();
    const view = await c.view();
    expect(view).toMatch(/<input[^>]*name="confirm"[^>]*required/);
    expect(view).toContain("Close and delete");
    expect(view).toContain("keep their own copies");
    const before = dump(c);
    for (const fields of [{}, { confirm: "no" }]) {
      const response = await close(c, fields);
      expect(response.status).toBe(400);
      expect(await response.text()).toContain("Tick the box");
    }
    expect(dump(c)).toBe(before);
  });

  const KINDS = ["first", "answer", "follow-up"] as const;
  it.each(KINDS)("AC-16: not while an email (%s) is being sent, but later", async (kind) => {
    const { c, send } = await aboutToSend(kind);
    const restart = stopAt(c, RECORD_SEND);
    await expect(send()).rejects.toThrow("stop");
    restart();
    const before = dump(c);
    const response = await close(c);
    expect([response.status, dump(c)]).toEqual([409, before]);
    expect(await response.text()).toContain("An email is being sent");
    later(60);
    await recoverAll(c.env, c.mail.fetch);
    expect((await close(c)).status).toBe(303);
  });

  it.each([false, true])("AC-16: closed twice (at once: %s) is kept once", async (atOnce) => {
    const c = await sentCase();
    const post = () => close(c);
    const both = atOnce ? await Promise.all([post(), post()]) : [await post(), await post()];
    expect(both.map((r) => r.status)).toEqual([303, 303]);
    expect(all(c, "closed_cases")).toHaveLength(1);
  });

  it("AC-16: closing doesn't reset the hourly limit; only times are kept, for a day", async () => {
    const app = testApp();
    for (let i = 0; i < 10; i++) {
      const c = await newCase(app);
      await c.approve();
      await close(c);
    }
    const next = await newCase(app);
    expect((await next.approve()).status).toBe(429);
    const kept = all(app, "closed_sends");
    expect(kept.map((s) => Object.keys(s))).toEqual(Array(10).fill(["claimed_at", "approved"]));
    later(61);
    await recoverAll(app.env, app.mail.fetch);
    expect(all(app, "closed_sends")).toHaveLength(10);
    expect((await next.approve()).status).toBe(303);
    later(24 * 60);
    await recoverAll(app.env, app.mail.fetch);
    expect(all(app, "closed_sends")).toEqual([]);
  });

  it.each([
    [47, 1],
    [48, 0],
  ])("AC-16: the daily limit counts %i closed sends and two more", async (more, answered) => {
    const a = await sentCase();
    const now = new Date().toISOString();
    a.env.DB.sql
      .prepare(
        `INSERT INTO emails
          (id, case_id, to_address, subject, body, state, created_at, claimed_at, follow_up)
          SELECT value, ?, '', '', '', 'sent', ?, ?, 1 FROM json_each(?)`,
      )
      .run(a.id, now, now, JSON.stringify([...Array(more).keys()]));
    await close(a);
    const b = await newCase(a);
    await b.approve();
    b.mail.writer = written("reply", "Please have a person reply.");
    await receive(b, { from: COMPANY });
    const sent = all(b, "emails").filter((e) => e.answers);
    expect(sent).toHaveLength(answered);
  });

  it.each([
    ["the AI judges", "ai", judged("bot")],
    ["the AI judges", "ai", judged("person")],
    ["the AI judges", "ai", judged("unsure")],
    ["the writer writes", "writer", written("reply", "Please have a person reply.")],
    ["the writer writes", "writer", written("ask", "Which colour?")],
    ["the writer writes", "writer", written("unknown")],
    ["the email is fetched", "answer", undefined],
  ] as const)("AC-16: closed while %s (%#), nothing is left", async (_, slow, result) => {
    const c = await sentCase();
    const notice = incoming(c, { from: COMPANY });
    const reply = result ?? c.mail.answer;
    c.mail[slow] = async () => {
      c.mail[slow] = reply;
      await close(c);
      return reply();
    };

    expect((await postNotice(c, notice)).status).toBe(200);

    expect([left(c), replies(c), alerts(c)]).toEqual([[], [], []]);
    expect(all(c, "closed_cases")).toHaveLength(1);
  });

  it("AC-16: a notice and a bounce for a closed case store nothing", async () => {
    const c = await sentCase();
    await close(c);
    const before = dump(c);
    expect((await receive(c, { from: COMPANY })).status).toBe(200);
    expect((await failureNotice(c, "email.bounced", "re_1")).status).toBe(200);
    expect([dump(c), left(c), alerts(c)]).toEqual([before, [], []]);
  });
});
