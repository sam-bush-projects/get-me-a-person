import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { followUpAll } from "../src/cases/follow-up.js";
import { ASSISTANT_LINE } from "../src/cases/domain.js";
import { alerts, answer, botCase, COMPANY, judged, newCase, outbox } from "./helpers.js";
import { receive, replies, sentCase, SITE, written } from "./helpers.js";

type App = Awaited<ReturnType<typeof newCase>>;

const START = Date.parse("2026-03-01T00:00:00.000Z");
const time = (days: number, ms = 0) => new Date(START + days * 86_400_000 + ms);
const at = (days: number, ms = 0) => void vi.setSystemTime(time(days, ms));
beforeEach(() => void vi.useFakeTimers({ toFake: ["Date"], now: START }));
afterEach(() => void vi.useRealTimers());

const run = (c: App) => followUpAll(c.env, c.mail.fetch);
const followUps = (c: App) => outbox(c).filter((e) => e.key?.startsWith("follow-up-"));
const state = (c: App) => c.rows("cases").find((row) => row.id === c.id)!.state;
const SILENT =
  "This case is stuck: no person answered 2 follow-ups. Reach them another way, or go on waiting.";

// Nothing just before that day; then two runs at once.
async function due(c: App, days: number) {
  at(days, -1);
  const before = outbox(c).length;
  await run(c);
  expect(outbox(c), `before day ${days}`).toHaveLength(before);
  at(days);
  await Promise.all([run(c), run(c)]);
  expect(outbox(c), `on day ${days}`).toHaveLength(before + 1);
}

// `count` emails claimed at `claimed` on a case: answers, or follow-ups.
function seed(c: App, caseId: string, count: number, claimed: string, followUp: 0 | 1) {
  const insert = c.env.DB.sql.prepare(
    `INSERT INTO emails
      (id, case_id, to_address, subject, body, state, created_at, claimed_at, answers, follow_up)
      VALUES (?, ?, 'help@example.com', 's', 'b', 'sent', ?, ?, ?, ?)`,
  );
  const answers = followUp ? null : "in_0";
  for (let i = 0; i < count; i++)
    insert.run(`seed-${followUp}-${i}`, caseId, claimed, claimed, answers, followUp);
}

// The company writes on that day. By default it is a receipt: the writer answers `none`.
let nth = 0;
async function wrote(c: App, days: number, from = COMPANY, changes = {}) {
  at(days);
  const created_at = time(days).toISOString();
  await receive(c, { id: `in_${++nth}`, from, created_at, ...changes });
}

describe("email-case-loop", () => {
  it("AC-13: follow-ups after 1 day and 3 more, then the case is stuck", async () => {
    const c = await newCase();
    await c.approve("EDITED by the owner.");
    for (const day of [1, 4, 7]) await due(c, day);

    const text = `${ASSISTANT_LINE}\n\nI am following up on this email. No person has answered it yet.\n\nEDITED by the owner.`;
    const sent = { from: c.address, to: ["help@example.com"], text };
    expect(followUps(c).map((e) => e.message)).toEqual(
      Array(2).fill({ ...sent, subject: "Re: A customer needs help" }),
    );
    expect(followUps(c).map((e) => e.key)).toEqual(
      [0, 1].map((day) => `follow-up-${c.id}-${time(day).toISOString()}`),
    );
    expect(alerts(c).map((a) => a.key)).toEqual([`alert-stuck-${c.id}-${time(4).toISOString()}`]);
    expect(alerts(c)[0]!.message.subject).toContain("No person has answered.");
    expect(alerts(c)[0]!.message.text).toContain(SILENT);
    expect(alerts(c)[0]!.message.text).toContain(`${SITE}/cases/${c.id}`);
    expect(state(c)).toBe("stuck");
    const view = await c.view();
    expect(view).toContain("Follow-up to help@example.com");
    expect(view).toContain(SILENT);
    expect(view.split("I am following up")).toHaveLength(3);
    at(30);
    await run(c);
    expect(outbox(c)).toHaveLength(3);

    // "Go on waiting" starts over.
    expect(view).toContain(`action="${c.path}/wait"`);
    await c.post(`${c.path}/wait`, {});
    expect(state(c)).toBe("waiting");
    for (const day of [31, 34, 37]) await due(c, day);
    expect([followUps(c).length, alerts(c).length, state(c)]).toEqual([4, 2, "stuck"]);
  });

  it.each<[string, string, () => Promise<App>]>([
    ["AC-13", "draft", () => newCase()],
    ["AC-13", "needs_you", () => sentCase(judged("unsure"))],
    ["AC-7", "person", () => sentCase(judged("person"))],
  ])("%s: no follow-up while the case is %s", async (_, expected, start) => {
    const c = await start();
    if (expected !== "draft") await wrote(c, 0);
    const before = outbox(c).length;
    at(30);
    await run(c);
    expect([outbox(c).length, state(c)]).toEqual([before, expected]);
  });

  it.each([0, 1])("AC-13: an error on case %i does not stop the other", async (broken) => {
    const first = await sentCase();
    const both = [first, await newCase(first)] as const;
    await both[1].approve();
    first.env.DB.sql.exec(`CREATE TRIGGER boom BEFORE INSERT ON emails
      WHEN NEW.case_id = '${both[broken]!.id}' BEGIN SELECT RAISE(ABORT, 'boom'); END`);
    at(1);
    await expect(run(first)).rejects.toThrow("boom");
    const sent = outbox(first).filter((e) => e.key?.startsWith("follow-up-"));
    expect(sent.map((e) => e.message.from)).toEqual([both[1 - broken]!.address]);
  });

  it.each<[string, string[], string]>([
    ["a new address", ["Kim <kim@example.com>"], "kim@example.com"],
    ["a subdomain", ["kim@mail.example.com"], "kim@mail.example.com"],
    ["nobody", [], "help@example.com"],
    ["a forger", ["eve@example.net"], "help@example.com"],
    ["no-reply after Kim", ["kim@example.com", "No-Reply@example.com"], "kim@example.com"],
    ["noreply+", ["noreply+t1@example.com", "do_not_reply@example.com"], "help@example.com"],
    ["no_reply-", ["no_reply-eu@example.com"], "help@example.com"],
    [
      "-noreply and no.reply",
      ["kim@example.com", "support-noreply@example.com", "no.reply@example.com"],
      "kim@example.com",
    ],
    [
      "donotreply_ and do-not-reply.",
      ["donotreply_1@example.com", "do-not-reply.eu@example.com"],
      "help@example.com",
    ],
    ["mailer-daemon", ["kim@example.com", "MAILER-DAEMON@example.com"], "kim@example.com"],
    ["postmaster", ["postmaster@example.com"], "help@example.com"],
    ["a name like it", ["noreplyton@example.com"], "noreplyton@example.com"],
  ])("AC-26: after %s the follow-up goes to the right one", async (_, writers, to) => {
    const c = await sentCase();
    for (const [i, from] of writers.entries()) await wrote(c, i / 1000, from);
    at(2);
    await run(c);
    expect(followUps(c).map((e) => e.message.to)).toEqual([[to]]);
  });

  it.each([
    ["Kim wrote before", ["kim@example.com"], "kim@example.com"],
    ["nobody else wrote", [], "help@example.com"],
  ])("AC-26: an answer to a no-reply address, when %s", async (_, earlier, to) => {
    const c = await sentCase();
    for (const from of earlier) await wrote(c, 0, from);
    c.mail.writer = written("reply", "Please have a person reply.");
    await wrote(c, 0.5, "no-reply@example.com");
    expect(replies(c).map((e) => e.message.to)).toEqual([[to]]);
  });

  it("AC-26: a follow-up is in the thread of the last email from the company", async () => {
    const c = await sentCase();
    await wrote(c, 0, COMPANY, { subject: "Ticket 7", message_id: "<c@example.com>" });
    await wrote(c, 0.1, "eve@example.net", { subject: "Forged", message_id: "<e@example.net>" });
    at(2);
    await run(c);
    expect(followUps(c)[0]!.message).toMatchObject({
      subject: "Re: Ticket 7",
      headers: { References: "<c@example.com>", "In-Reply-To": "<c@example.com>" },
    });
  });

  it.each([
    [COMPANY, 5, 9, "waiting"],
    ["eve@example.net", 4, 7, "stuck"],
  ])(
    "AC-26: an email from %s after each follow-up, and the clock",
    async (from, second, stuck, after) => {
      const c = await sentCase();
      await due(c, 1);
      await wrote(c, 2, from);
      await due(c, second);
      await wrote(c, second + 1, from);
      await due(c, stuck);
      expect([followUps(c).length, alerts(c).length, state(c)]).toEqual([2, 1, "stuck"]);
      await wrote(c, 10, from);
      expect(state(c)).toBe(after);
      if (after === "stuck") return;
      // The count goes on, until an answer of ours starts it over.
      await due(c, 13);
      expect([followUps(c).length, state(c)]).toEqual([2, "stuck"]);
      c.mail.writer = written("reply", "Please have a person reply.");
      await wrote(c, 14);
      await due(c, 15);
      expect([followUps(c).length, state(c)]).toEqual([3, "waiting"]);
    },
  );

  it("AC-13: an answered question restarts the clock", async () => {
    const c = await botCase(written("ask", "Which colour?"));
    c.mail.writer = written("none");
    at(5);
    await answer(c, "Blue");
    await due(c, 6);
  });

  it.each([
    [49, 1, "waiting"],
    [50, 0, "needs_you"],
  ])("AC-21: with %i emails in a day, %i follow-up is sent", async (total, sent, expected) => {
    const c = await sentCase();
    const other = await newCase(c);
    seed(c, other.id, total, time(0.9).toISOString(), 0);
    at(1);
    await run(c);
    expect([followUps(c).length, alerts(c).length, state(c)]).toEqual([sent, 1 - sent, expected]);
    const [row] = c.rows("emails").filter((e) => e.follow_up);
    expect(row!.reason).toBe(sent ? null : "The daily limit of emails was reached.");
    // Follow-ups do not use up the owner's hourly limit.
    seed(c, other.id, 10, time(1).toISOString(), 1);
    expect((await other.approve()).status).toBe(303);
  });

  it("AC-25: a refused follow-up alerts once and is not tried again", async () => {
    const c = await sentCase();
    let calls = 0; // the follow-up is refused, the alert is accepted
    c.mail.answer = async () =>
      Response.json({ id: "re_2" }, { status: ++calls === 1 ? 422 : 200 });
    for (const day of [1, 4, 30]) {
      at(day);
      await run(c);
    }
    expect([followUps(c).length, alerts(c).length, state(c)]).toEqual([1, 1, "needs_you"]);
    expect(await c.view()).toContain("Not sent.");
  });
});
