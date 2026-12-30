import { describe, expect, it, vi } from "vitest";
import { FORM, newCase, testApp } from "./helpers.js";

const LINE = /automated assistant/gi;

// What the app posted to the email service.
const sent = (call: { init: RequestInit }) =>
  JSON.parse(call.init.body as string) as Record<string, string>;

// The calls that are not alerts to the owner: every email to the company.
const notAlerts = (calls: { init: RequestInit }[]) =>
  calls.filter(
    ({ init }) => !new Headers(init.headers).get("Idempotency-Key")?.startsWith("alert-"),
  );

const answers = (status: number) => async () =>
  Response.json({ message: `bad help@example.com: ${FORM.problem}` }, { status });
const throws = (error: Error) => async () => Promise.reject(error);

async function approveCases(app: ReturnType<typeof testApp>, count: number) {
  for (let i = 0; i < count; i++) expect((await (await newCase(app)).approve()).status).toBe(303);
}

type Outcome = [string, "failed" | "uncertain", () => Promise<Response>];
const FAILURES: Outcome[] = [
  ...[401, 422, 429].map((n): Outcome => [`status ${n}`, "failed", answers(n)]),
  ...[408, 409, 500, 503].map((n): Outcome => [`status ${n}`, "uncertain", answers(n)]),
  ["a network error", "uncertain", throws(new TypeError("fetch failed"))],
  ["a timeout", "uncertain", throws(new DOMException("slow", "TimeoutError"))],
  ["an answer that is not JSON", "uncertain", async () => new Response("<html>")],
  ["an answer with no id", "uncertain", async () => Response.json({})],
];

describe("email-case-loop", () => {
  it("AC-2: creating and viewing a case saves a draft and sends nothing", async () => {
    const c = await newCase();

    const home = await (await c.get("/")).text();
    expect(home).toContain('href="/cases/new"');
    expect(home).toContain(`href="${c.path}"`);
    expect(await (await c.get("/cases/new")).text()).toMatch(/password/i);
    // The line is shown above the text box, outside the editable text.
    expect((await c.view()).split("<textarea")[0]).toMatch(LINE);
    expect(c.draft).not.toMatch(LINE);
    expect(c.draft).toContain(FORM.problem);
    expect(c.draft).toContain(FORM.facts);
    expect(c.draft).toMatch(/person/i);
    expect(c.draft).not.toContain(c.env.OWNER_EMAIL);
    expect(c.rows("cases")[0]).toMatchObject({ ...FORM, state: "draft" });
    const email = { case_id: c.id, to_address: FORM.support_address, state: "draft" };
    expect(c.rows("emails")).toMatchObject([email]);
    expect((await c.get("/cases/nope")).status).toBe(404);
    expect((await c.post("/cases/nope/approve", { body: "Hello" })).status).toBe(404);
    expect(c.mail.calls).toEqual([]);
  });

  it("AC-2: each case gets its own address with a random part", async () => {
    const first = await newCase();
    expect(first.address).toMatch(/^case-[0-9a-f]{32}@mail\.example\.com$/);
    expect((await newCase(first)).address).not.toBe(first.address);
  });

  it.each([
    ["no company", { company: "" }],
    ["a blank problem", { problem: "  \r\n " }],
    ["a word as the address", { support_address: "help" }],
    ["two addresses", { support_address: "a@example.com, b@example.com" }],
    ["a named address", { support_address: "Help <help@example.com>" }],
    ["an added line", { support_address: "a@example.com\nBcc: b@example.com" }],
    ["a card number in the problem", { problem: "My card is 4111 1111 1111 1111." }],
    ["an unspaced card number", { problem: "Card 4111111111111111" }],
    ["a dotted card number", { problem: "Card 4111.1111.1111.1111" }],
    ["a card number and its expiry", { problem: "4111 1111 1111 1111 12/27" }],
    ["an unspaced card number and its expiry", { problem: "4111111111111111 12/27" }],
    ["a card number and its code", { facts: "3782 822463 10005 1234" }],
    ["a digit before a card number", { facts: "2 4111 1111 1111 1111" }],
    ["a card number split over two lines", { problem: "Card 4111 1111\n1111 1111" }],
    ["a group on the line before a card number", { problem: "5678\n4111 1111\n1111 1111" }],
    ["a group on the line before a 4-6-5 card", { problem: "5678\n3782 822463\n10005" }],
    ["a Social Security number in the problem", { problem: "It is 078-05-1120." }],
    ["a card number in the facts", { facts: "Card: 4111-1111-1111-1111" }],
  ])("AC-2: a form with %s is refused and nothing is saved", async (_, change) => {
    const app = testApp();

    const response = await app.post("/cases", { ...FORM, ...change });

    expect(response.status).toBe(400);
    expect(await response.text()).toMatch(/<p[ >]/);
    expect([...app.rows("cases"), ...app.rows("emails")]).toEqual([]);
  });

  it("AC-2: order and phone numbers are accepted", async () => {
    const facts = "Order 4111 1111 1111 1112\r\nOrder 123456789\r\nPhone 555-010-1234";
    const c = await newCase(testApp(), { ...FORM, facts });
    expect(c.draft).toContain(facts.replaceAll("\r\n", "\n"));
  });

  it.each([
    ["phone numbers", "Call 212-555-0104\n312-555-0199"],
    ["dates", "Called 2026-12-04\n2026-12-05"],
  ])("AC-2: two %s on neighbouring lines are accepted", async (_, text) => {
    const c = await newCase();

    expect((await c.post("/cases", { ...FORM, problem: text })).status).toBe(303);
    expect((await c.approve(text)).status).toBe(303);
    expect(sent(c.mail.calls[0]!).text).toContain(text);
  });

  it("AC-2: an empty MAIL_DOMAIN gets 500 naming it, with nothing saved", async () => {
    const app = testApp();
    app.env.MAIL_DOMAIN = "";

    const response = await app.post("/cases", FORM);

    expect(response.status).toBe(500);
    expect(await response.text()).toContain("MAIL_DOMAIN");
    expect(app.rows("cases")).toEqual([]);
  });

  it("AC-2: approval sends one text email from the case's address", async () => {
    const c = await newCase();

    const response = await c.approve();

    expect([response.status, response.headers.get("Location")]).toEqual([303, c.path]);
    expect(c.mail.calls).toHaveLength(1);
    const [call] = c.mail.calls;
    const email = c.rows("emails")[0]!;
    expect(call!.url).toBe("https://api.resend.com/emails");
    expect(call!.init.method).toBe("POST");
    expect(call!.init.signal).toBeInstanceOf(AbortSignal);
    const headers = new Headers(call!.init.headers);
    expect(headers.get("Authorization")).toBe(`Bearer ${c.env.RESEND_API_KEY}`);
    expect(headers.get("Idempotency-Key")).toBe(email.id);
    expect(headers.get("User-Agent")).toBeTruthy();
    const payload = sent(call!);
    expect(payload.from).toContain(c.address);
    expect([payload.to].flat()).toEqual([FORM.support_address]);
    expect(payload.subject).toBeTruthy();
    expect(payload.html).toBeUndefined();
    expect(payload.text).toContain(FORM.problem);
    expect(payload.text!.match(LINE)).toHaveLength(1);
    expect(payload.text).toMatch(/customer/i);
    expect(payload.text).not.toContain(c.env.OWNER_EMAIL);
    expect(email).toMatchObject({ state: "sent", reason: null, provider_id: "re_1" });
    expect(c.rows("cases")[0]!.state).toBe("waiting");
  });

  it("AC-2: an edited email is sent as edited and keeps the assistant line", async () => {
    const c = await newCase();

    await c.approve("  Order 123456789\r\nPlease ask a person.  ");

    const edited = "Order 123456789\nPlease ask a person.";
    const { text } = sent(c.mail.calls[0]!);
    expect(text).toContain(edited);
    expect(text).toMatch(LINE);
    expect(text).not.toContain(FORM.problem);
    expect(c.rows("emails")[0]!.body).toContain(edited);
  });

  it.each([
    ["an empty body", " \r\n "],
    ["a card number", "Charge 4111 1111 1111 1111"],
    ["a Social Security number", "It is 078-05-1120"],
  ])("AC-2: approving %s is refused and stays a draft", async (_, body) => {
    const c = await newCase();

    expect((await c.approve(body)).status).toBe(400);

    expect(c.rows("emails")[0]).toMatchObject({ state: "draft", body: c.draft });
    expect(c.mail.calls).toEqual([]);
  });

  it.each([
    ["an en dash", "\u2013"],
    ["a line break", "\n"],
    ["a non-breaking space", "\u00a0"],
    ["a spaced dash", " - "],
    ["a zero-width space", "\u200b"],
  ])("AC-2: card and Social Security numbers split by %s are refused", async (_, gap) => {
    const c = await newCase();

    for (const groups of ["4111 1111 1111 1111", "078 05 1120"]) {
      const text = `Number ${groups.split(" ").join(gap)}`;
      expect((await c.post("/cases", { ...FORM, problem: text })).status, text).toBe(400);
      expect((await c.approve(text)).status, text).toBe(400);
    }
    expect(c.rows("cases")).toHaveLength(1);
    expect(c.mail.calls).toEqual([]);
  });

  it("AC-2: an empty RESEND_API_KEY or MAIL_DOMAIN gets 500 on approval", async () => {
    for (const name of ["RESEND_API_KEY", "MAIL_DOMAIN"] as const) {
      const c = await newCase();
      c.env[name] = "";

      for (const response of [await c.post("/cases", FORM), await c.approve()]) {
        expect(response.status).toBe(500);
        expect(await response.text()).toContain(name);
      }
      expect(c.rows("cases")).toHaveLength(1);
      expect(c.rows("emails")[0]!.state).toBe("draft");
      expect(c.mail.calls).toEqual([]);
    }
  });

  it("AC-2: the 11th approval in an hour gets 429 and stays a draft until it passes", async () => {
    const c = await newCase();
    c.mail.answer = answers(500); // an uncertain send counts too
    await approveCases(c, 1);
    c.mail.answer = async () => Response.json({ id: "re_1" });
    await approveCases(c, 9);

    const response = await c.approve("Other text");

    expect(response.status).toBe(429);
    expect(await response.text()).toMatch(/<p[ >]/);
    expect(notAlerts(c.mail.calls)).toHaveLength(10);
    expect(c.rows("emails")[0]).toMatchObject({ state: "draft", body: c.draft });
    const claimedAgo = (minutes: number, id: string) =>
      c.env.DB.sql
        .prepare("UPDATE emails SET claimed_at = ? WHERE id = ?")
        .run(new Date(Date.now() - minutes * 60_000).toISOString(), id);
    c.rows("emails").forEach(({ id }, i) => i && claimedAgo(i === 1 ? 61 : 59, id!));
    expect((await c.approve()).status).toBe(303);
    expect((await (await newCase(c)).approve()).status).toBe(429);
  });

  it("AC-2: approvals at the same time can't pass the hourly limit", async () => {
    const app = testApp();
    await approveCases(app, 9);
    const last = [await newCase(app), await newCase(app), await newCase(app)];

    const statuses = (await Promise.all(last.map((c) => c.approve()))).map((r) => r.status);

    expect(statuses.sort()).toEqual([303, 429, 429]);
    expect(app.mail.calls).toHaveLength(10);
  });

  it.each(FAILURES)("AC-2: %s leaves the email %s", async (_, state, answer) => {
    const c = await newCase();
    c.mail.answer = answer;

    expect((await c.approve()).status).toBe(303);

    const email = c.rows("emails")[0]!;
    expect(email.state).toBe(state);
    expect(c.rows("cases")[0]!.state).toBe("needs_you");
    expect(email.reason).toBeTruthy();
    expect(email.reason).not.toMatch(/@|never arrived|test-resend-key/);
    const view = await c.view();
    expect(view).not.toContain('/approve"');
    expect(view.replaceAll("&#39;", "'")).toContain(email.reason);
    expect(/may have been sent/i.test(view)).toBe(state === "uncertain");
  });

  it.each([
    ["was accepted", async () => Response.json({ id: "re_1" })],
    ["failed", answers(422)],
    ["was uncertain", answers(500)],
  ])("AC-3: approving again after the send %s sends nothing", async (_, answer) => {
    const c = await newCase();
    c.mail.answer = answer;

    expect((await c.approve()).status).toBe(303);
    expect((await c.approve("Other text")).status).toBeLessThan(500);

    expect(notAlerts(c.mail.calls)).toHaveLength(1);
    expect(c.rows("emails")).toHaveLength(1);
    expect(c.rows("emails")[0]!.body).not.toContain("Other text");
  });

  it("AC-3: two approvals at the same time send exactly one email", async () => {
    const c = await newCase();
    let release = () => {};
    const held = new Promise<void>((done) => (release = done));
    const ok = () => Response.json({ id: "re_1" });
    // Only the first send is held, so a wrong second send cannot hang the test.
    c.mail.answer = async () => (c.mail.calls.length === 1 ? held.then(ok) : ok());

    const both = [c.approve(), c.approve()];
    await vi.waitFor(() => expect(c.mail.calls.length).toBeGreaterThan(0));
    await c.approve(); // while the first is still sending
    expect(await c.view()).not.toContain("<form");
    release();
    await Promise.all(both);

    expect(c.mail.calls).toHaveLength(1);
    expect(c.rows("emails")[0]!.state).toBe("sent");
  });
});
