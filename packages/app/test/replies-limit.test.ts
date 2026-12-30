import { describe, expect, it } from "vitest";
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

describe("email-case-loop", () => {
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
