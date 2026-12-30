import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { incoming, newCase, postNotice, receive, signNotice } from "./helpers.js";

type Signed = Record<string, string>;

const nothing = async (response: Response, status: number) =>
  expect([response.status, await response.text()]).toEqual([status, ""]);

// What a wrong notice changes: the body sent, or its headers.
type Forge = (body: string, good: Signed, secret: string) => [string, Signed];
const signature =
  (value: (good: string) => string): Forge =>
  (body, good) => [body, { ...good, "svix-signature": value(good["svix-signature"]!) }];
const without =
  (name: string): Forge =>
  (body, good) => [body, Object.fromEntries(Object.entries(good).filter(([k]) => k !== name))];
const signedAt =
  (seconds: number): Forge =>
  (body, _, secret) => [body, signNotice(secret, body, Date.now() + seconds * 1000)];

// The stored body of the one reply a new case gets.
async function stored(changes: Record<string, unknown>) {
  const c = await newCase();
  await nothing(await receive(c, changes), 200);
  return c.rows("replies")[0]!.body!;
}

afterEach(() => void vi.restoreAllMocks());

describe("email-case-loop", () => {
  it("AC-4: a signed notice fetches the email onto its case, and the draft stays usable", async () => {
    const c = await newCase();

    await nothing(await receive(c, { id: "in/1?x" }), 200);

    const { url, init } = c.mail.calls[0]!;
    expect(url).toBe("https://api.resend.com/emails/receiving/in%2F1%3Fx?html_format=cid");
    expect([init.method ?? "GET", init.signal instanceof AbortSignal]).toEqual(["GET", true]);
    const headers = new Headers(init.headers);
    expect(headers.get("Authorization")).toBe(`Bearer ${c.env.RESEND_API_KEY}`);
    expect(headers.get("User-Agent")).toBeTruthy();
    expect(headers.get("Idempotency-Key")).toBeNull();
    const received_at = "2026-02-01T10:00:00.000Z";
    expect(c.rows("replies")).toMatchObject([{ case_id: c.id, received_at }]);
    const view = await c.view();
    expect(view).toContain("robin@example.org");
    expect(view).toContain("Re: A customer needs help");
    expect(view).toContain("We are looking into it.");
    expect(c.rows("cases")[0]!.state).toBe("draft");
    const box = /<textarea[^>]*name="body"[^>]*>\n([\s\S]*?)<\/textarea>/;
    expect(box.exec(view)?.[1]).toContain("My order never arrived.");
    c.mail.answer = async () => Response.json({ id: "re_1" });
    expect((await c.approve()).status).toBe(303);
    expect(c.rows("emails")).toMatchObject([{ state: "sent", body: c.draft }]);
    expect(await c.view()).toContain("We are looking into it.");
  });

  it.each<[string, number, (a: string, other: string) => object]>([
    ["to, in capitals", 1, (a) => ({ to: [a.toUpperCase()] })],
    ["cc", 1, (a) => ({ to: ["x@example.com"], cc: [a] })],
    ["bcc", 1, (a) => ({ to: ["x@example.com"], bcc: [a] })],
    ["received_for, with a name", 1, (a) => ({ to: [], received_for: [`"Help" <${a}>`] })],
    ["to and cc, for two cases", 2, (a, other) => ({ to: [a], cc: [other] })],
  ])("AC-4: the case address is found in %s", async (_, copies, fields) => {
    const c = await newCase();
    const other = await newCase(c);

    await nothing(await receive(c, { ...fields(c.address, other.address) }), 200);

    const ids = c.rows("replies").map((r) => r.case_id);
    expect(ids.sort()).toEqual([c.id, other.id].slice(0, copies).sort());
  });

  it("AC-4: replies are shown oldest first, and an unreadable time becomes now", async () => {
    const c = await newCase();
    await receive(c, { id: "b", text: "Second", created_at: "2026-02-02 10:00:00.000000+00" });
    await receive(c, { id: "a", text: "First", created_at: "2026-02-01 10:00:00.000000+00" });

    const view = await c.view();
    expect(view.indexOf("First")).toBeGreaterThan(0);
    expect(view.indexOf("First")).toBeLessThan(view.indexOf("Second"));

    await receive(c, { id: "c", text: "Third", created_at: "soon" });
    const third = c.rows("replies").find((r) => r.body === "Third")!;
    expect(Math.abs(Date.parse(third.received_at!) - Date.now())).toBeLessThan(60_000);
  });

  it.each<[string, number, Forge]>([
    ["another key", 400, (body) => [body, signNotice("whsec_b3RoZXIta2V5", body)]],
    ["a changed body", 400, (body, good) => [`${body} `, good]],
    ["an old timestamp", 400, signedAt(-310)],
    ["a future timestamp", 400, signedAt(310)],
    ["no id", 400, without("svix-id")],
    ["no timestamp", 400, without("svix-timestamp")],
    ["no signature", 400, without("svix-signature")],
    ["junk base64", 400, signature(() => "v1,!!not-base64!!")],
    ["another version", 400, signature((good) => good.replace("v1,", "v2,"))],
    ["a timestamp 290 seconds old", 200, signedAt(-290)],
    ["a second signature that matches", 200, signature((good) => `v1,AAAA ${good}`)],
  ])("AC-4: a notice with %s gets %i", async (_, status, forge) => {
    const c = await newCase();
    const body = incoming(c);
    const secret = c.env.RESEND_WEBHOOK_SECRET;

    await nothing(await postNotice(c, ...forge(body, signNotice(secret, body), secret)), status);

    const stored = status === 200 ? 1 : 0;
    expect([c.mail.calls.length, c.rows("replies").length]).toEqual([stored, stored]);
  });

  it("AC-4: the check matches Svix's published test vector", async () => {
    const { verifyNotice } = await import("../src/email/webhook.js");
    const secret = "whsec_plJ3nmyCDGBKInavdOK15jsl"; // credential-scan: allow
    const body = '{"event_type":"ping","data":{"success":true}}';
    const headers = new Headers({
      "svix-id": "msg_loFOjxBNrRLzqYUf",
      "svix-timestamp": "1731705121",
      "svix-signature": "v1,rAvfW3dJ/X/qxhsaXPOyyCGmRKsaKWcsNccKXlIktD0=",
    });

    expect(await verifyNotice(headers, body, secret, 1731705121_000)).toBe(true);
    expect(await verifyNotice(headers, `${body} `, secret, 1731705121_000)).toBe(false);
  });

  it.each([
    ["RESEND_WEBHOOK_SECRET", "", 500],
    ["RESEND_API_KEY", "", 500],
    ["ANTHROPIC_API_KEY", "", 500],
    ["MAIL_DOMAIN", "", 500],
    ["RESEND_WEBHOOK_SECRET", "whsec_!!!", 400],
  ] as const)("AC-4: %s set to %j gets %i and no name", async (name, value, status) => {
    const c = await newCase();
    const body = incoming(c);
    const headers = signNotice(c.env.RESEND_WEBHOOK_SECRET, body);
    c.env[name] = value;

    await nothing(await postNotice(c, body, headers), status);

    expect([c.mail.calls.length, c.rows("replies").length]).toEqual([0, 0]);
  });

  it.each([
    ["another event type", (body: string) => body.replace("email.received", "email.bounced")],
    ["no email id", (body: string) => body.replace('"email_id"', '"other"')],
    ["an email id that is not text", (body: string) => body.replace('"in_1"', "7")],
    ["no case address", (body: string) => body.replace(/case-\w+@[\w.]+/, "x@example.com")],
    ["an unknown address", (body: string) => body.replace(/case-\w+/, `case-${"0".repeat(32)}`)],
  ])("AC-4: a notice with %s gets 200, with no fetch and nothing stored", async (_, change) => {
    const c = await newCase();

    await nothing(await postNotice(c, change(incoming(c))), 200);

    expect([c.mail.calls.length, c.rows("replies").length]).toEqual([0, 0]);
  });

  it.each([
    ["status 404", async () => Response.json({}, { status: 404 })],
    ["status 500", async () => Response.json({}, { status: 500 })],
    ["a network error", async () => Promise.reject(new TypeError("fetch failed"))],
    ["a timeout", async () => Promise.reject(new DOMException("slow", "TimeoutError"))],
    ["an answer that is not JSON", async () => new Response("<html>")],
    ["an answer with no email", async () => Response.json({})],
  ])("AC-4: a fetch with %s gets 502, and the next delivery works", async (_, answer) => {
    const methods = ["log", "info", "warn", "error", "debug"] as const;
    const logs = methods.map((name) => vi.spyOn(console, name));
    const c = await newCase();
    const body = incoming(c);
    const good = c.mail.answer;
    c.mail.answer = answer;

    await nothing(await postNotice(c, body), 502);
    expect(c.rows("replies")).toEqual([]);

    c.mail.answer = good;
    await nothing(await postNotice(c, body), 200);
    expect(c.rows("replies")).toHaveLength(1);
    expect(logs.flatMap((log) => log.mock.calls)).toEqual([]); // no email text in logs
  });

  it("AC-4: an HTML-only email is kept as readable text", async () => {
    const html = `<html><head><title>HEAD</title></head><body><!-- COMMENT -->
      <style>.x { color: STYLE }</style><script>SCRIPT()</script>
      <p>Fish &amp; chips &#8364;5 &#x41;&nbsp;B</p><p>Next</p>
      <a href="https://example.com/help">Help page</a></body></html>`;

    const body = await stored({ text: null, html });

    expect(body).toMatch(/Fish & chips €5 A\sB/);
    expect(body).toMatch(/B[^\n]*\n\s*Next/);
    expect(body).toMatch(/Help page[^\n]*https:\/\/example\.com\/help/);
    expect(body).not.toMatch(/HEAD|COMMENT|STYLE|SCRIPT|<p|<a /);
  });

  const noText = /^\[This email has no text\.\]$/;
  it.each<[string, string | null, RegExp]>([
    ["an unclosed head", "<head><title>Gone</title><body><p>Still here</p>", /^Still here$/],
    ["table cells", "<table><tr><td>Price</td><td>Total</td></tr></table>", /^Price[ \t]+Total$/],
    ["a bare <", "<p>1 < 2</p>", /^1 < 2$/],
    ["bad entities", "<p>&bogus; &#99999999;</p>", /^&bogus; &#99999999;$/],
    ["odd but closed blocks", "<!---><script>x</script x><style-x>Kept</style-x>", /^Kept$/],
    ["invisible padding", "<p>&zwnj;&nbsp;&#8203;&shy;</p>", noText],
    ["only an image", '<p><img src="https://example.com/a.png"></p>', noText],
    ["no body at all", null, noText],
  ])("AC-4: HTML with %s is stored right", async (_, html, expected) => {
    expect(await stored({ text: null, html })).toMatch(expected);
  });

  const evil = "href=https://evil.example.net/";
  const help = /^Help \(https:\/\/example\.com\/help\)$/;
  it.each<[string, string, RegExp]>([
    ["in an earlier value", `title="x ${evil}" href="https://example.com/help"`, help],
    ["in a single-quoted value", `title='x ${evil}' HREF = 'https://example.com/help'`, help],
    ["in a value, with no link", `title="see ${evil}"`, /^Help$/],
    ["after an unclosed quote", `title="x ${evil}`, /^Help$/],
  ])("AC-4: an href= %s is not the link's target", async (_, attributes, expected) => {
    expect(await stored({ text: null, html: `<a ${attributes}>Help</a>` })).toMatch(expected);
  });

  it.each(['a="" ', "a ", '"', "'", "href= ", 'a="'])(
    "AC-4: an <a> tag holding about 1 MB of %j is handled quickly",
    async (piece) => {
      const html = `<p>Hello</p><a ${piece.repeat(Math.ceil(1_000_000 / piece.length))}>`;
      const start = performance.now();

      const body = await stored({ text: null, html });

      expect(performance.now() - start).toBeLessThan(2000);
      expect(body).toBe("Hello");
    },
  );

  it.each(["<a ", "<a href='https://example.com/'>", "<style", "<script>", "<!--", "<head>"])(
    "AC-4: about 1 MB of unclosed %j is handled quickly",
    async (piece) => {
      const html = `<p>Hello</p>${piece.repeat(Math.ceil(1_000_000 / piece.length))}`;
      const start = performance.now();

      const body = await stored({ text: null, html });

      expect(performance.now() - start).toBeLessThan(2000);
      expect(body.slice(0, 5)).toBe("Hello");
    },
  );

  it.each<[string, number, Record<string, unknown>]>([
    ["plain text", 100_000, { text: "x".repeat(150_000) }],
    ["a surrogate pair at the limit", 99_999, { text: `${"x".repeat(99_999)}😀 and more` }],
    ["HTML only", 100_000, { text: null, html: `<p>${"x".repeat(150_000)}</p>` }],
  ])("AC-4: a very long body (%s) is cut and says so", async (_, kept, changes) => {
    const body = await stored(changes);

    expect(body.startsWith("x".repeat(kept))).toBe(true);
    expect(body.slice(kept)).toMatch(/^\n[^\n]*(cut|shortened|truncated)[^\n]*$/i);
  });

  it.each([
    ["one after the other", async (send: () => Promise<Response>) => [await send(), await send()]],
    ["at the same time", (send: () => Promise<Response>) => Promise.all([send(), send()])],
  ])("AC-5: a notice delivered twice %s leaves one copy", async (_, twice) => {
    const c = await newCase();
    await c.approve();
    const body = incoming(c);

    const responses = await twice(() => postNotice(c, body));

    expect(responses.map((r) => r.status)).toEqual([200, 200]);
    expect(c.rows("replies")).toHaveLength(1);
    expect((await c.view()).split("We are looking into it.")).toHaveLength(2);
    expect(c.mail.calls.filter((call) => call.init.method === "POST")).toHaveLength(1); // only the approved first email
  });

  it.each([
    ["one IPv4 address", ["192.0.2.1"], "192.0.2.1", "192.0.2.2"],
    [
      "one IPv6 /64",
      ["2001:db8:1:2::1", "2001:db8:1:2:aaaa::2"],
      "2001:0DB8:0001:0002:ffff:ffff:ffff:ffff",
      "2001:db8:1:3::1",
    ],
    ["a /64 written with ::", ["2001:db8::1"], "2001:db8:0:0:5::", "2001:db8:0:1::1"],
    ["no address header", [null], null, "192.0.2.2"],
  ])("AC-20: the 61st notice from %s gets 429", async (_, from, last, other) => {
    const c = await newCase();
    for (let i = 0; i < 60; i++) {
      const response = await postNotice(c, "{}", undefined, from[i % from.length]!);
      expect(response.status).toBe(200);
    }
    const body = incoming(c);
    const calls = c.env.DB.calls;

    await nothing(await postNotice(c, body, undefined, last), 429);
    expect([c.env.DB.calls, c.mail.calls.length]).toEqual([calls, 0]);

    await nothing(await postNotice(c, body, undefined, other), 200);
    expect(c.rows("replies")).toHaveLength(1);
  });

  it("AC-20: the deployed limit is 60 notices in 60 seconds", () => {
    const text = readFileSync(new URL("../wrangler.jsonc", import.meta.url), "utf8");
    expect(text).toMatch(/"name": "NOTICE_LIMIT",[^}]*"simple": { "limit": 60, "period": 60 }/);
  });

  it.each([
    [0, null],
    [1, "This email had 1 attachment. It is not stored."],
    [2, "This email had 2 attachments. They are not stored."],
  ])("AC-24: %i attachments are counted and said, never stored", async (count, line) => {
    const c = await newCase();
    const file = { id: "att_1", filename: "invoice-7.pdf", content_type: "application/pdf" };

    await nothing(await receive(c, { attachments: Array(count).fill(file) }), 200);

    expect(c.mail.calls).toHaveLength(1); // the email only, no file
    expect(c.rows("replies")).toMatchObject([{ attachments: count }]);
    expect(JSON.stringify(c.rows("replies"))).not.toMatch(/invoice-7|att_1/);
    if (line) expect(await c.view()).toContain(line);
    else expect(await c.view()).not.toMatch(/attachment/i);
  });
});
