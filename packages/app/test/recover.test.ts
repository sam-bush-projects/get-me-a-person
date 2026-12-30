// What a stop left halfway. No criterion covers a stop: each test is named after the one it keeps true.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { followUpAll } from "../src/cases/follow-up.js";
import { recoverAll } from "../src/cases/recover.js";
import { aboutToSend, alerts, answer, botCase, COMPANY, judged, later } from "./helpers.js";
import { newCase, outbox, receive, RECORD_SEND, replies, sentCase, SITE } from "./helpers.js";
import { failureNotice, questionId, stopAt, written } from "./helpers.js";

type App = Awaited<ReturnType<typeof newCase>>;

beforeEach(() => void vi.useFakeTimers({ toFake: ["Date"], now: Date.parse("2026-02-01T10:00Z") }));
afterEach(() => void vi.useRealTimers());

const run = (c: App) => recoverAll(c.env, c.mail.fetch);
const toCompany = (c: App) => outbox(c).filter((e) => !e.key?.startsWith("alert-"));
const state = (c: App) => c.rows("cases")[0]!.state;
const accept = async () => Response.json({ id: "re_9" });

const fail = () => {
  throw new Error("stop");
};
// Stops the app just before an alert goes out, until the returned function is called.
function stopAlerts(c: App) {
  const domain = c.env.MAIL_DOMAIN;
  c.env.MAIL_DOMAIN = { toString: fail } as unknown as string;
  return () => void (c.env.MAIL_DOMAIN = domain);
}

async function stopped(restart: () => unknown, work: () => Promise<unknown>) {
  await expect(work()).rejects.toThrow("stop");
  restart();
}

// Nothing for 9 minutes, then two runs at once.
async function recovers(c: App) {
  const before = [outbox(c).length, c.mail.aiCalls.length];
  later(9);
  await run(c);
  expect([outbox(c).length, c.mail.aiCalls.length]).toEqual(before);
  later(2);
  await Promise.all([run(c), run(c)]);
}

describe("email-case-loop", () => {
  it.each(["first", "answer", "follow-up", "over-limit"] as const)(
    "AC-14: the %s email left in sending is settled, never sent again",
    async (kind) => {
      const limit = kind === "over-limit";
      const { c, send } = await aboutToSend(limit ? "follow-up" : kind);
      await stopped(stopAt(c, RECORD_SEND), send);
      // At the daily limit a follow-up is claimed with no time, and never sent.
      if (limit) c.env.DB.sql.exec("UPDATE emails SET claimed_at = NULL WHERE follow_up = 1");
      const sent = toCompany(c).length;
      await recovers(c);
      later(60);
      await run(c);

      const reason = limit
        ? "The daily limit of emails was reached."
        : "The app stopped while sending this email.";
      const row = c.rows("emails").at(-1);
      expect(row).toMatchObject({ state: limit ? "failed" : "uncertain", reason });
      expect([state(c), toCompany(c).length, alerts(c).length]).toEqual(["needs_you", sent, 1]);
      expect(alerts(c)[0]!.message.text).toContain(reason);
    },
  );

  it.each([
    ["before its verdict", "UPDATE OF verdict ON replies", 1],
    ["before its answer", "INSERT ON emails", 0],
  ])("AC-5: a reply stopped %s is answered once", async (_, event, judgedAgain) => {
    const c = await sentCase();
    c.mail.writer = written("reply", "Please have a person reply.");
    await stopped(stopAt(c, event), () => receive(c, { from: COMPANY }));
    const judgements = c.mail.aiCalls.length;
    await recovers(c);
    later(60);
    await run(c);
    expect(c.mail.aiCalls).toHaveLength(judgements + judgedAgain);
    expect(replies(c).map((e) => e.key)).toEqual([`reply-${c.id}-in_1`]);
  });

  it.each([
    ["in_1", "no other email waiting"],
    ["in_2", "a later email waiting"],
  ])("AC-10: a stop after the owner's answer: %s is answered, with %s", async (id) => {
    const c = await botCase(written("ask", "Which colour?"));
    c.mail.writer = written("reply", "Please have a person reply.");
    if (id === "in_2") {
      await receive(c, { id, from: COMPANY, created_at: "2026-02-01T11:00:00.000Z" });
    }
    later(120);
    await stopped(stopAt(c, "INSERT ON emails"), () => answer(c, "Blue"));
    const judgements = c.mail.aiCalls.length;
    await recovers(c);
    later(60);
    await run(c);
    expect(c.mail.aiCalls).toHaveLength(judgements);
    expect(replies(c).map((e) => e.key)).toEqual([`reply-${c.id}-${id}`]);
  });

  it("AC-7: a second email after a person still reaches the owner", async () => {
    const c = await sentCase(judged("person"));
    await receive(c);
    await stopped(stopAlerts(c), () => receive(c, { id: "in_2", text: "SECOND" }));
    const judgements = c.mail.aiCalls.length;
    c.mail.answer = accept;
    await recovers(c);
    later(60);
    await run(c);
    const [one, two] = ["in_1", "in_2"].map((i) => `alert-${c.id}-${i}`);
    // The second may carry a suffix: a key of its own, if the first try reached the service.
    expect(alerts(c).map((a) => a.key)).toEqual([one, expect.stringContaining(two!)]);
    expect(alerts(c)[1]!.message.text).toContain("SECOND");
    expect(c.mail.aiCalls).toHaveLength(judgements);
    expect(state(c)).toBe("person");
  });

  it("AC-7: a stopped bot email is not taken up again after a person replied", async () => {
    const c = await sentCase();
    c.mail.writer = written("ask", "Which colour?");
    await stopped(stopAt(c, "INSERT ON questions"), () => receive(c, { from: COMPANY }));
    c.mail.ai = judged("person");
    await receive(c, { id: "in_2", from: COMPANY });
    await recovers(c);
    expect(alerts(c).map((a) => a.key)).toEqual([`alert-${c.id}-in_2`]);
    expect(c.rows("replies")[0]!.outcome).toBe("Not answered: a person replied.");
  });

  it("AC-7: an email from before the first one was approved is never taken up", async () => {
    const c = await newCase();
    await receive(c, { from: COMPANY });
    later(1);
    await c.approve();
    await recovers(c);
    expect([c.mail.aiCalls.length, outbox(c).length]).toEqual([0, 0]);
  });

  it("AC-10: a stop while an unsure email's question is saved: it is asked once", async () => {
    const c = await sentCase(judged("unsure"));
    await stopped(stopAt(c, "INSERT ON questions"), () => receive(c, { from: COMPANY }));
    await recovers(c);
    expect([state(c), alerts(c).length]).toEqual(["needs_you", 1]);
    expect(await answer(c, "It is a bot.")).toMatchObject({ status: 303 });
  });

  it.each([
    ["needs_you", "This case needs you.", "unsure"],
    ["person", "A person replied.", "person"],
    ["stuck", "No person has answered.", ""],
  ])("AC-25: a stop before the alert, case %s", async (expected, what, verdict) => {
    const c = await sentCase(judged(verdict));
    if (verdict) {
      await stopped(stopAlerts(c), () => receive(c));
    } else {
      for (const days of [1, 3]) {
        later(days * 24 * 60);
        await followUpAll(c.env, c.mail.fetch);
      }
      later(3 * 24 * 60);
      await stopped(stopAlerts(c), () => followUpAll(c.env, c.mail.fetch));
    }
    const due = new Date().toISOString();
    c.mail.answer = accept;
    await recovers(c);
    later(60);
    await run(c);
    expect(state(c)).toBe(expected);
    expect(alerts(c).map((a) => a.key)).toEqual([`alert-owed-${c.id}-${due}`]);
    const { subject, text } = alerts(c)[0]!.message;
    expect(subject).toContain(what);
    expect(text).toContain(
      "An earlier alert about this may not have reached you. The case page shows what happened.",
    );
    expect(text).toContain(`${SITE}/cases/${c.id}`);
  });

  it.each<[string, () => Promise<{ c: App; work: () => Promise<unknown> }>]>([
    [
      "a bounce",
      async () => {
        const c = await sentCase();
        return { c, work: () => failureNotice(c, "email.bounced", "re_1") };
      },
    ],
    [
      "a refused send",
      async () => {
        const c = await newCase();
        c.mail.answer = async () => Response.json({}, { status: 422 });
        return { c, work: () => c.approve() };
      },
    ],
    [
      "the writer's question",
      async () => {
        const c = await sentCase();
        c.mail.writer = written("ask", "Which colour?");
        return { c, work: () => receive(c, { from: COMPANY }) };
      },
    ],
    [
      "the reply limit",
      async () => {
        const c = await botCase();
        for (let i = 2; i <= 6; i++) await receive(c, { id: `in_${i}`, from: COMPANY });
        return { c, work: () => receive(c, { id: "in_7", from: COMPANY }) };
      },
    ],
  ])("AC-25: a stop before the alert after %s", async (_, start) => {
    const { c, work } = await start();
    await stopped(stopAlerts(c), work);
    expect([state(c), alerts(c)]).toEqual(["needs_you", []]);
    const due = new Date().toISOString();
    c.mail.answer = accept;
    await recovers(c);
    later(60);
    await run(c);
    expect([state(c), alerts(c).map((a) => a.key)]).toEqual([
      "needs_you",
      [`alert-owed-${c.id}-${due}`],
    ]);
  });

  it("AC-25: a refused alert is tried again until accepted, then no more", async () => {
    const c = await newCase();
    c.mail.answer = async () => Response.json({}, { status: 422 });
    await c.approve();
    later(11);
    await run(c);
    c.mail.answer = accept;
    for (let i = 0; i < 3; i++) {
      later(60);
      await run(c);
    }
    const keys = alerts(c).map((a) => a.key);
    expect(keys).toHaveLength(3);
    expect(keys[2]).toBe(keys[1]);
    expect(keys[1]).toContain(`alert-owed-${c.id}-`);
  });

  it("AC-25: no alert is owed after Go on waiting", async () => {
    const c = await newCase();
    c.mail.answer = async () => Response.json({}, { status: 500 });
    await c.approve();
    await c.post(`${c.path}/wait`, {});
    later(60);
    await run(c);
    expect(c.rows("cases")[0]).toMatchObject({ state: "waiting", alert_due: null });
    expect(alerts(c)).toHaveLength(1);
  });

  it("AC-25: a problem that comes up while an alert is sent keeps its own", async () => {
    const c = await newCase();
    c.mail.answer = async () => {
      c.mail.answer = async () => {
        later(1);
        const now = new Date().toISOString();
        c.env.DB.sql.prepare("UPDATE cases SET alert_due = ?").run(now);
        return accept();
      };
      return Response.json({}, { status: 422 });
    };
    await c.approve();
    const due = c.rows("cases")[0]!.alert_due;
    expect(due).toBe(new Date().toISOString());
    c.mail.answer = accept;
    later(11);
    await run(c);
    expect(alerts(c).map((a) => a.key)).toEqual([
      expect.not.stringContaining("owed"),
      `alert-owed-${c.id}-${due}`,
    ]);
  });

  it("AC-10: a newer email's question saved while the AI writes about an older one stays", async () => {
    const c = await sentCase();
    c.mail.writer = async () => {
      c.mail.writer = written("ask", "Which colour?");
      await receive(c, { id: "in_2", from: COMPANY, created_at: "2026-02-01T11:00:00.000Z" });
      return written("ask", "Which size?")();
    };
    await receive(c, { from: COMPANY });
    const page = await c.view();
    expect(page).toContain("Which colour?");
    expect(page).not.toContain("Which size?");
    expect(alerts(c).map((a) => a.key)).toEqual([`alert-${c.id}-in_2`]);
    expect(c.rows("replies").find((r) => r.email_id === "in_1")!.outcome).toBe(
      "Not answered: the case needs you.",
    );
  });

  it("AC-10: a send that was not accepted drops the open question", async () => {
    const { c, send } = await aboutToSend("first");
    await stopped(stopAt(c, RECORD_SEND), send);
    c.mail.writer = written("ask", "Which colour?");
    await receive(c, { from: COMPANY });
    const question = await questionId(c);
    later(11);
    await run(c);
    expect(c.rows("emails")[0]!.state).toBe("uncertain");
    expect(await c.view()).not.toContain('name="question"');
    expect(await answer(c, "Blue", question)).toMatchObject({ status: 409 });
  });

  it.each([
    ["bot", 0],
    ["unsure", 1],
  ])(
    "AC-10: an older %s email, handled late, leaves the newer question open",
    async (late, told) => {
      const c = await sentCase();
      c.mail.writer = written("ask", "Which colour?");
      await stopped(stopAt(c, "UPDATE OF verdict ON replies"), () => receive(c, { from: COMPANY }));
      await receive(c, { id: "in_2", from: COMPANY, created_at: "2026-02-01T11:00:00.000Z" });
      const question = await questionId(c);
      const before = [c.mail.writerCalls.length, alerts(c).length];
      c.mail.ai = judged(late);
      await recovers(c);
      expect(c.rows("replies").find((r) => r.email_id === "in_1")!.verdict).toBe(late);
      expect(await questionId(c)).toBe(question);
      expect([c.mail.writerCalls.length, alerts(c).length]).toEqual([before[0], before[1]! + told]);
      c.mail.writer = written("reply", "Please have a person reply.");
      await answer(c, "Blue", question);
      expect(replies(c).map((e) => e.key)).toEqual([`reply-${c.id}-in_2`]);
    },
  );

  it("AC-7: an unclear alert about a second email is tried again with the same key", async () => {
    const c = await sentCase(judged("person"));
    await receive(c);
    await stopped(stopAlerts(c), () => receive(c, { id: "in_2" }));
    c.mail.answer = async () => Response.json({}, { status: 500 });
    for (let i = 0; i < 2; i++) {
      later(60);
      await run(c);
    }
    const tries = alerts(c).filter((a) => a.key!.includes("in_2"));
    const key = `alert-${c.id}-in_2-again`;
    expect(tries.map((a) => a.key)).toEqual([key, key]);
    expect(tries[1]!.message).toEqual(tries[0]!.message);
  });

  it.each([0, 1])("AC-14: an error on case %i does not stop the other", async (broken) => {
    const first = await newCase();
    const both = [first, await newCase(first)] as const;
    let restart = stopAt(first, RECORD_SEND);
    for (const c of both) await expect(c.approve()).rejects.toThrow("stop");
    restart();
    restart = stopAt(first, `${RECORD_SEND} WHEN NEW.case_id = '${both[broken]!.id}'`);
    later(11);
    await stopped(restart, () => run(first));
    const other = first.rows("emails").find((e) => e.case_id === both[1 - broken]!.id);
    expect(other!.state).toBe("uncertain");
  });
});
