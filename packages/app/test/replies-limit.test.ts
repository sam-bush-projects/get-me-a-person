import { describe, expect, it, vi } from "vitest";
import { alerts, COMPANY, newCase, receive, replies, sentCase, written } from "./helpers.js";

type App = Awaited<ReturnType<typeof newCase>>;

// `count` automatic replies claimed `hours` ago, on another case, whose own draft stays unclaimed.
function claimed(c: App, caseId: string, count: number, hours: number) {
  const at = new Date(Date.now() - hours * 3_600_000).toISOString();
  const insert = c.env.DB.sql.prepare(
    `INSERT INTO emails (id, case_id, to_address, subject, body, state, created_at, claimed_at, answers)
      VALUES (?, ?, 'help@example.com', 's', 'b', 'sent', ?, ?, 'in_0')`,
  );
  for (let i = 0; i < count; i++) insert.run(`seed-${hours}-${i}`, caseId, at, at);
}

const STUCK = "This case is stuck: the app sent 6 replies and no person answered.";

// Two bot emails whose replies are both written before either is claimed.
async function compete(c: App) {
  let release!: () => void;
  const gate = new Promise<void>((resolve) => (release = resolve));
  c.mail.writer = () => gate.then(written("reply", "Please have a person reply."));
  const both = [];
  for (const id of ["in_1", "in_2"]) {
    both.push(receive(c, { id, from: COMPANY }));
    await vi.waitFor(() => expect(c.mail.writerCalls).toHaveLength(both.length));
  }
  release();
  await Promise.all(both);
}

describe("email-case-loop", () => {
  it.each([
    [5, 1, "waiting"],
    [6, 0, "needs_you"],
  ])("AC-12: after %i replies on the case, %i more is sent", async (before, sent, state) => {
    const c = await sentCase();
    const other = await newCase(c);
    claimed(c, other.id, 6, 30); // another case's replies don't count
    claimed(c, c.id, before, 25);
    c.mail.writer = written("reply", "Please have a person reply.");
    await receive(c, { from: COMPANY });

    expect([c.mail.writerCalls.length, replies(c).length]).toEqual([sent, sent]);
    expect(c.rows("cases").find((row) => row.id === c.id)!.state).toBe(state);
    expect(alerts(c).map((a) => a.message.text!.includes(STUCK))).toEqual(sent ? [] : [true]);
    expect((await c.view()).includes(STUCK)).toBe(!sent);
  });

  it("AC-12: two emails competing for the 6th place send one", async () => {
    const c = await sentCase();
    claimed(c, c.id, 5, 25);
    await compete(c);

    expect(replies(c)).toHaveLength(1);
    expect(alerts(c).map((a) => a.message.text!.includes(STUCK))).toEqual([true]);
  });

  it("AC-21: two replies competing for the last daily place send one", async () => {
    const c = await sentCase();
    claimed(c, (await newCase(c)).id, 48, 0.5);
    await compete(c);

    expect([replies(c).length, alerts(c).length]).toEqual([1, 1]);
  });

  it.each([
    [49, 1, "waiting"],
    [50, 0, "needs_you"],
  ])("AC-21: with %i emails in a day, %i automatic reply is sent", async (total, sent, state) => {
    const c = await sentCase(); // its first email is one of the total
    const other = await newCase(c);
    claimed(c, other.id, total - 1, 0.5);
    claimed(c, other.id, 60, 25); // older than a day: not counted
    c.mail.writer = written("reply", "Please have a person reply.");
    await receive(c, { from: COMPANY });

    expect([replies(c).length, alerts(c).length]).toEqual([sent, 1 - sent]);
    expect(c.rows("cases").find((row) => row.id === c.id)!.state).toBe(state);
    expect(c.rows("replies")[0]!.outcome).toBeTruthy();

    // The daily limit never stops the owner, and automatic replies don't use up the hourly one.
    expect((await other.approve()).status).toBe(303);
    expect(c.mail.calls.at(-1)!.init.body).toContain(other.address);
  });
});
