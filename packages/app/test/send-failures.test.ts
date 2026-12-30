import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { followUpAll } from "../src/cases/follow-up.js";
import { recoverAll } from "../src/cases/recover.js";
import { aboutToSend, alerts, botCase, failureNotice, judged, later } from "./helpers.js";
import { newCase, outbox, receive, sentCase, signNotice, written } from "./helpers.js";

type App = Awaited<ReturnType<typeof newCase>>;

beforeEach(() => void vi.useFakeTimers({ toFake: ["Date"], now: Date.parse("2026-02-01T10:00Z") }));
afterEach(() => void vi.useRealTimers());

const BOUNCED = "It bounced: the company's mail server refused it.";
const state = (c: App) => c.rows("cases")[0]!.state;
const lost = (c: App) => alerts(c).filter((a) => a.message.subject!.includes("not delivered"));

// Thirty days of hourly runs, as far as they matter: nothing goes to the company again.
async function neverRetried(c: App) {
  const before = outbox(c).length;
  later(30 * 24 * 60);
  await recoverAll(c.env, c.mail.fetch);
  await followUpAll(c.env, c.mail.fetch);
  expect(outbox(c)).toHaveLength(before);
}

describe("email-case-loop", () => {
  it.each([
    ["email.bounced", "first", BOUNCED],
    ["email.failed", "answer", "The email service could not send it."],
    [
      "email.suppressed",
      "follow-up",
      "The email service blocks this address after an earlier bounce or complaint.",
    ],
  ] as const)("AC-14: %s for the %s email", async (type, kind, reason) => {
    const { c, send } = await aboutToSend(kind);
    await send();
    const email = c.rows("emails").at(-1)!;
    const others = c.rows("emails").slice(0, -1);
    for (let i = 0; i < 2; i++) {
      expect((await failureNotice(c, type, email.provider_id!)).status).toBe(200);
    }

    expect(c.rows("emails")).toEqual([...others, { ...email, state: "failed", reason }]);
    expect(state(c)).toBe("needs_you");
    expect(lost(c).map((a) => a.key)).toEqual([`alert-${email.id}`]);
    expect(lost(c)[0]!.message.subject).toContain("Your email was not delivered.");
    expect(lost(c)[0]!.message.text).toContain(reason);
    const view = await c.view();
    expect(view).toContain(reason.replace("'", "&#39;"));
    expect(view + JSON.stringify(lost(c))).not.toContain("NOTICE-TEXT");
    expect(view).toContain("Not delivered.");
    expect(view).not.toContain("Not sent.");
    await neverRetried(c);
  });

  it.each(["first", "answer", "follow-up"] as const)("AC-14: a refused %s email", async (kind) => {
    const { c, send } = await aboutToSend(kind);
    const real = c.mail.fetch;
    // Only what goes out from the case's address is refused: alerts and received emails are not.
    c.mail.fetch = async (input, init = {}) => {
      const response = await real(input, init);
      const ours = init.method === "POST" && String(init.body).includes(`"from":"${c.address}"`);
      return ours ? new Response("{}", { status: 422 }) : response;
    };
    await send();
    const email = c.rows("emails").at(-1)!;
    const reason = "The email service answered with status 422.";

    expect(email).toMatchObject({ state: "failed", reason });
    expect(state(c)).toBe("needs_you");
    expect(alerts(c).map((a) => a.key)).toEqual([`alert-${email.id}`]);
    const view = await c.view();
    expect(view).toContain(reason);
    expect(view).toContain("Not sent.");
    expect(view).not.toContain("Not delivered.");
    // A refused first email leaves nothing to wait for.
    if (kind === "first") expect(view).not.toContain(`action="${c.path}/wait"`);
    await neverRetried(c);
  });

  it("AC-14: after a bounce of the first email the owner can go on waiting", async () => {
    const c = await sentCase();
    await failureNotice(c, "email.bounced", "re_1");
    expect(await c.view()).toContain(`action="${c.path}/wait"`);
    await c.post(`${c.path}/wait`, {});
    expect(state(c)).toBe("waiting");
  });

  it("AC-14: a bounce before our send is recorded is asked for again", async () => {
    const c = await newCase();
    let early = 0;
    c.mail.answer = async () => {
      c.mail.answer = async () => Response.json({ id: "re_alert" });
      early = (await failureNotice(c, "email.bounced", "re_1")).status;
      return Response.json({ id: "re_1" });
    };
    await c.approve();
    expect([early, state(c), lost(c).length]).toEqual([503, "waiting", 0]);
    expect((await failureNotice(c, "email.bounced", "re_1")).status).toBe(200);
    expect([state(c), lost(c).length]).toEqual(["needs_you", 1]);
  });

  it.each([
    ["a person replied", () => sentCase(judged("person")), "person"],
    ["a question is open", () => botCase(written("ask", "Which colour?")), "needs_you"],
  ])("AC-14: a bounce after %s", async (_, start, expected) => {
    const c = await start();
    if (expected === "person") await receive(c);
    await failureNotice(c, "email.bounced", "re_1");
    expect([state(c), lost(c).length]).toEqual([expected, 1]);
    expect(c.rows("emails")[0]).toMatchObject({ state: "failed", reason: BOUNCED });
    const open = c.env.DB.sql.prepare("SELECT * FROM questions WHERE answer IS NULL").all();
    expect(open).toEqual([]);
  });

  it.each(["first", "answer", "follow-up"] as const)(
    "AC-14: a bounce of the %s email after an unclear send, also after Go on waiting",
    async (kind) => {
      const { c, send } = await aboutToSend(kind);
      const real = c.mail.fetch;
      // Only what goes out from the case's address gets an unclear answer.
      c.mail.fetch = async (input, init = {}) => {
        const response = await real(input, init);
        const ours = init.method === "POST" && String(init.body).includes(`"from":"${c.address}"`);
        return ours ? new Response("{}", { status: 500 }) : response;
      };
      await send();
      const email = c.rows("emails").at(-1)!;
      expect([email.state, alerts(c).length]).toEqual(["uncertain", 1]);
      await c.post(`${c.path}/wait`, {});
      expect(state(c)).toBe("waiting");
      const others = c.rows("emails").slice(0, -1);
      for (let i = 0; i < 2; i++) {
        const args = ["email.bounced", "re_lost", c.address, undefined, email.to_address] as const;
        expect((await failureNotice(c, ...args)).status).toBe(200);
      }
      const bounced = { ...email, state: "failed", reason: BOUNCED, provider_id: "re_lost" };
      expect(c.rows("emails")).toEqual([...others, bounced]);
      expect(state(c)).toBe("needs_you");
      // A key of its own: the unclear send's alert used the first one.
      expect(lost(c).map((a) => a.key)).toEqual([`alert-${email.id}-bounced`]);
      await neverRetried(c);
    },
  );

  it("AC-14: with two unclear sends, the first bounce is about the last one", async () => {
    const { c, send } = await aboutToSend("follow-up");
    c.env.DB.sql.exec("UPDATE emails SET state = 'uncertain', provider_id = NULL");
    await send();
    c.env.DB.sql.exec("UPDATE emails SET state = 'uncertain', provider_id = NULL");
    // The same notice twice takes only one.
    for (let i = 0; i < 2; i++) await failureNotice(c, "email.bounced", "re_a");
    expect(lost(c)).toHaveLength(1);
    expect(c.rows("emails").map((e) => e.provider_id)).toEqual([null, "re_a"]);
    await failureNotice(c, "email.bounced", "re_b");
    expect(c.rows("emails").map((e) => e.provider_id)).toEqual(["re_b", "re_a"]);
  });

  it("AC-14: a notice about another address does not touch an unclear send", async () => {
    const c = await newCase();
    c.mail.answer = async () => new Response("{}", { status: 500 });
    await c.approve();
    c.env.DB.sql.exec("UPDATE emails SET to_address = 'other@example.com'");
    expect((await failureNotice(c, "email.bounced", "re_lost")).status).toBe(200);
    expect([c.rows("emails")[0]!.state, lost(c).length]).toEqual(["uncertain", 0]);
  });

  it.each([0, 1])("AC-14: of two unclear sends to one address, case %i bounces", async (n) => {
    const a = await newCase();
    a.mail.answer = async () => new Response("{}", { status: 500 });
    await a.approve();
    const b = await newCase(a);
    await b.approve();
    const named = [a, b][n]!;
    await failureNotice(named, "email.bounced", "re_lost");
    const states = Object.fromEntries(a.rows("emails").map((e) => [e.case_id, e.state]));
    expect(states).toEqual({ [a.id]: "uncertain", [b.id]: "uncertain", [named.id]: "failed" });
  });

  it("AC-14: a notice that is forged, unknown or about an alert changes nothing", async () => {
    const c = await sentCase();
    const before = [c.rows("cases"), c.rows("emails")];
    const forged = signNotice(`whsec_${btoa("another secret")}`, "{}");
    const bad = await failureNotice(c, "email.bounced", "re_1", c.address, forged);
    expect(bad.status).toBe(400);
    expect((await failureNotice(c, "email.bounced", "re_unknown")).status).toBe(200);
    const calls = c.env.DB.calls;
    const own = await failureNotice(c, "email.bounced", "re_1", "alerts@mail.example.com");
    expect([own.status, c.env.DB.calls]).toEqual([200, calls]);
    expect([c.rows("cases"), c.rows("emails")]).toEqual(before);
    expect(outbox(c)).toEqual([]);
  });
});
