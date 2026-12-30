import { afterEach, describe, expect, it, vi } from "vitest";
import { incoming, judged, newCase, outbox, postNotice } from "./helpers.js";
import { receive, sentCase, SITE } from "./helpers.js";

type App = Awaited<ReturnType<typeof newCase>>;
type Answer = () => Promise<Response>;

const status =
  (code: number): Answer =>
  async () =>
    Response.json({ message: "PRIVATE words" }, { status: code });
const offline: Answer = async () => Promise.reject(new TypeError("PRIVATE words"));

// Resend's next calls get these answers, and later ones what they got before.
function next(c: App, ...answers: Answer[]) {
  const then = c.mail.answer;
  c.mail.answer = () => (answers.shift() ?? then)();
}

// A case whose first send got `answer`, and whose alert about that got `alert`.
async function failedCase(answer: Answer, ...alert: Answer[]) {
  const c = await newCase();
  next(c, answer, ...alert);
  await c.approve();
  return c;
}

// A sent case that got one reply with this verdict.
async function replied(verdict: string) {
  const c = await sentCase(judged(verdict));
  await receive(c);
  return c;
}

const LINE = "An alert to you may not have arrived. Check this page for news.";
const warned = async (c: App) => (await c.view()).includes(LINE);
const state = (c: App) => c.rows("cases")[0]!.state;
const alertedAt = (c: App) => c.rows("replies").map((r) => r.alerted_at);
const ISO = expect.stringMatching(/^\d{4}-\d\d-\d\dT[\d:.]+Z$/);

afterEach(() => void vi.restoreAllMocks());

describe("email-case-loop", () => {
  it.each<[string, Answer, string]>([
    ["status 422", status(422), "failed"],
    ["status 500", status(500), "uncertain"],
    ["a network error", offline, "uncertain"],
  ])("AC-25: a first send with %s alerts the owner once", async (_, answer, sendState) => {
    const c = await failedCase(answer);
    await c.approve();

    const [email] = c.rows("emails");
    expect(email).toMatchObject({ state: sendState });
    expect(outbox(c)).toHaveLength(1);
    const [{ key, message }] = outbox(c) as [ReturnType<typeof outbox>[number]];
    expect(key).toBe(`alert-${email!.id}`);
    expect(message.from).toBe(`alerts@${c.env.MAIL_DOMAIN}`);
    expect(message.to).toEqual([c.env.OWNER_EMAIL]);
    expect(message.text).toContain(email!.reason);
    expect(message.text).toContain(`${SITE}/cases/${c.id}`);
    expect(JSON.stringify(message)).not.toMatch(/never arrived|1234-5678|automated assistant/);
    expect(await warned(c)).toBe(false);
  });

  it("AC-25: a send that fails after a person replied still alerts the owner", async () => {
    const c = await newCase();
    c.mail.ai = judged("person");
    next(c, async () => {
      await receive(c);
      return status(422)();
    });
    await c.approve();

    const keys = outbox(c).map((email) => email.key);
    expect(keys).toEqual([`alert-${c.id}-in_1`, `alert-${c.rows("emails")[0]!.id}`]);
    expect(state(c)).toBe("person");
  });

  it.each<[string, Answer]>([
    ["status 422", status(422)],
    ["status 500", status(500)],
    ["a network error", offline],
  ])("AC-25: a send alert with %s is shown until one is accepted", async (_, alert) => {
    const c = await failedCase(status(422), alert);
    expect(await warned(c)).toBe(true);

    c.mail.ai = judged("person");
    await receive(c);

    expect(await warned(c)).toBe(false);
    expect(alertedAt(c)).toEqual([ISO]);
  });

  it.each<[string, Answer]>([
    ["status 422", status(422)],
    ["a network error", offline],
  ])("AC-25: a reply alert with %s is shown until one is accepted", async (_, alert) => {
    const c = await sentCase(judged("unsure"));
    const body = incoming(c);
    next(c, c.mail.answer, alert); // the fetch of the email works
    expect((await postNotice(c, body)).status).toBe(200);
    expect(await warned(c)).toBe(true);
    expect(alertedAt(c)).toEqual([null]);

    await receive(c, { id: "in_2" });

    expect(await warned(c)).toBe(false);
    expect(alertedAt(c)).toEqual([null, ISO]);
  });

  it("AC-25: a sent email and a bot reply alert nobody", async () => {
    const c = await sentCase();
    await receive(c);

    expect(outbox(c)).toEqual([]);
    expect(alertedAt(c)).toEqual([null]);
    expect(await warned(c)).toBe(false);
  });

  it.each<[string, () => Promise<App>]>([
    ["sent", () => replied("unsure")],
    ["uncertain, its alert lost", () => failedCase(status(500), status(500))],
  ])("AC-25: go on waiting after a first email that is %s", async (_, start) => {
    const c = await start();
    const button = new RegExp(`action="${c.path}/wait"[\\s\\S]*Go on waiting`);
    const line = await warned(c);
    const calls = () => [c.mail.calls.length, c.mail.aiCalls.length];
    const before = calls();
    expect(await c.view()).toMatch(button);
    await c.get(`${c.path}/wait`);
    expect(state(c)).toBe("needs_you");

    const response = await c.post(`${c.path}/wait`, {});

    expect([response.status, response.headers.get("Location")]).toEqual([303, c.path]);
    expect(state(c)).toBe("waiting");
    expect(calls()).toEqual(before);
    expect(await warned(c)).toBe(line);
    expect(await c.view()).not.toMatch(button);
  });

  it.each<[string, string, () => Promise<App>]>([
    ["a failed first email", "needs_you", () => failedCase(status(422))],
    ["a draft", "draft", () => newCase()],
    ["a sent email", "waiting", () => sentCase()],
    ["a person's reply", "person", () => replied("person")],
  ])("AC-25: no going on after %s", async (_, expected, start) => {
    const c = await start();
    expect(await c.view()).not.toContain("Go on waiting");

    const response = await c.post(`${c.path}/wait`, {});

    expect([response.status, response.headers.get("Location")]).toEqual([303, c.path]);
    expect(state(c)).toBe(expected);
  });

  it("AC-25: nothing is logged while approving, judging and alerting, also on failures", async () => {
    const methods = ["log", "info", "warn", "error", "debug", "trace"] as const;
    const logs = methods.map((name) => vi.spyOn(console, name));
    const c = await failedCase(status(500), offline);
    c.mail.ai = status(500);
    const body = incoming(c, { text: "PRIVATE words" });
    next(c, c.mail.answer, offline);
    await postNotice(c, body);

    expect(outbox(c)).toHaveLength(2); // both alerts were tried
    expect(logs.flatMap((log) => log.mock.calls)).toEqual([]);
  });
});
