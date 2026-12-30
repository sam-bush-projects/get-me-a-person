import { createHmac, randomBytes } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import { exportJWK, generateKeyPair, SignJWT, type JWTPayload } from "jose";
import { vi } from "vitest";
import { handle, type Env } from "../src/app.js";
import { followUpAll } from "../src/cases/follow-up.js";
import type { Db } from "../src/db.js";

const MIGRATIONS = new URL("../migrations/", import.meta.url);

// D1 stand-in: the real migrations in memory. `calls` counts what the app asked for.
export function fakeD1() {
  const sql = new DatabaseSync(":memory:");
  for (const file of readdirSync(MIGRATIONS).sort()) {
    sql.exec(readFileSync(new URL(file, MIGRATIONS), "utf8"));
  }
  const statement = (query: string, values: SQLInputValue[] = []) => {
    const write = () => ({
      meta: { changes: Number(sql.prepare(query).run(...values).changes) },
    });
    return {
      bind: (...next: SQLInputValue[]) => statement(query, next),
      first: async () => sql.prepare(query).get(...values) ?? null,
      all: async () => ({ results: sql.prepare(query).all(...values) }),
      run: async () => write(),
      write,
    };
  };
  const db = {
    sql, // for seeding and checking; not counted
    calls: 0,
    prepare(query: string) {
      db.calls++;
      return statement(query);
    },
    // One transaction, as in D1.
    async batch(statements: { write(): unknown }[]) {
      sql.exec("BEGIN");
      try {
        const results = statements.map((s) => s.write());
        sql.exec("COMMIT");
        return results;
      } catch (error) {
        sql.exec("ROLLBACK");
        throw error;
      }
    },
  };
  return db as unknown as typeof db & Db;
}

// Cloudflare's rate limit binding: counts per key and never resets.
function fakeLimiter() {
  const counts = new Map<string, number>();
  const limit = async ({ key }: { key: string }) => {
    counts.set(key, (counts.get(key) ?? 0) + 1);
    return { success: counts.get(key)! <= 60 };
  };
  return { limit };
}

export function testEnv(overrides: Partial<Omit<Env, "DB">> = {}) {
  return {
    DB: fakeD1(),
    TEAM_DOMAIN: "https://team.example.com",
    POLICY_AUD: "test-audience",
    OWNER_EMAIL: "owner@example.com",
    RESEND_API_KEY: "test-resend-key", // credential-scan: allow
    MAIL_DOMAIN: "mail.example.com",
    ANTHROPIC_API_KEY: "test-anthropic-key", // credential-scan: allow
    RESEND_WEBHOOK_SECRET: `whsec_${randomBytes(24).toString("base64")}`,
    NOTICE_LIMIT: fakeLimiter(),
    ...overrides,
  } satisfies Env;
}

const pair = await generateKeyPair("RS256");
export const keys = async () => pair.publicKey;
export const publicJwk = () => exportJWK(pair.publicKey);

// A valid owner sign-in unless overridden. `expires: null` leaves `exp` out.
export function signIn({
  claims = {} as JWTPayload,
  key = pair.privateKey,
  expires = "5m" as string | number | null,
} = {}) {
  const env = testEnv();
  const jwt = new SignJWT({
    iss: env.TEAM_DOMAIN,
    aud: env.POLICY_AUD,
    email: env.OWNER_EMAIL,
    ...claims,
  }).setProtectedHeader({ alg: "RS256" });
  if (expires !== null) jwt.setExpirationTime(expires);
  return jwt.sign(key);
}

export const SITE = "https://app.example.com";

// A Messages API answer holding `text`.
export const aiAnswer =
  (text: string, stop_reason = "end_turn", content: object[] = [{ type: "text", text }]) =>
  async () =>
    Response.json({ id: "msg_1", type: "message", role: "assistant", content, stop_reason });
export const judged = (verdict: string, summary = "A summary.", own_address = false) =>
  aiAnswer(JSON.stringify({ summary, verdict, own_address }));

export const written = (action: string, text = "") => aiAnswer(JSON.stringify({ action, text }));

// Resend and AI stand-in. Set `answer` (email), `ai` (judge) or `writer` (reply) to change it.
export function fakeMail() {
  const mail = {
    calls: [] as { url: string; init: RequestInit }[],
    aiCalls: [] as { url: string; init: RequestInit }[],
    writerCalls: [] as { url: string; init: RequestInit }[],
    ai: judged("bot"),
    writer: written("none"),
    answer: async (): Promise<Response> => Response.json({ id: "re_1" }),
    fetch: async (input: string | URL | Request, init: RequestInit = {}) => {
      const toAi = String(input) === "https://api.anthropic.com/v1/messages";
      // The two AI calls differ by the answer they ask for: only the writer's has `action`.
      const toWriter =
        toAi && "action" in JSON.parse(init.body as string).output_config.format.schema.properties;
      const calls = toWriter ? mail.writerCalls : toAi ? mail.aiCalls : mail.calls;
      calls.push({ url: String(input), init });
      return toWriter ? mail.writer() : toAi ? mail.ai() : mail.answer();
    },
  };
  return mail;
}

// The app as the signed-in owner uses it: `get` a page, `post` a form.
export function testApp() {
  const env = testEnv();
  const mail = fakeMail();
  async function send(path: string, fields?: Record<string, string>) {
    // Signed in anew each time: a sign-in lasts 5 minutes, and some tests move the clock.
    const headers = { "Cf-Access-Jwt-Assertion": await signIn(), Origin: SITE };
    const body = fields && new URLSearchParams(fields);
    const init = body ? { method: "POST", headers, body } : { headers };
    return handle(new Request(SITE + path, init), env, { keys, fetch: mail.fetch });
  }
  const rows = (table: "cases" | "emails" | "replies") =>
    env.DB.sql.prepare(`SELECT * FROM ${table}`).all() as Record<string, string>[];
  return { env, mail, rows, get: (path: string) => send(path), post: send };
}

export const FORM = {
  company: "Example Widgets",
  support_address: "help@example.com",
  problem: "My order never arrived.",
  facts: "Order number 1234-5678",
};

const ENTITIES: Record<string, string> = { lt: "<", gt: ">", quot: '"', "#39": "'", amp: "&" };
export const unescape = (text: string) =>
  text.replace(/&(lt|gt|quot|#39|amp);/g, (_, name: string) => ENTITIES[name]!);

// A case made through the form. `draft` is the email as the owner's browser shows it.
export async function newCase(app = testApp(), form = FORM) {
  const created = await app.post("/cases", form);
  if (created.status !== 303) throw new Error(`POST /cases answered ${created.status}`);
  const path = created.headers.get("Location")!;
  const row = app.rows("cases").find((c) => path === `/cases/${c.id}`)!;
  const view = async () => (await app.get(path)).text();
  const box = /<textarea[^>]*>\n?([\s\S]*?)<\/textarea>/;
  const draft = unescape(box.exec(await view())?.[1] ?? "");
  const approve = (body = draft) => app.post(`${path}/approve`, { body });
  return { ...app, id: row.id!, address: row.address!, path, view, draft, approve };
}

type App = ReturnType<typeof testApp> & { address?: string };
type CaseApp = Awaited<ReturnType<typeof newCase>>;

// A case whose first email is sent, with the AI set to `ai`.
export async function sentCase(ai = judged("bot")) {
  const c = await newCase();
  await c.approve();
  c.mail.ai = ai;
  return c;
}

// Every email posted after the approved first one.
export const outbox = (c: CaseApp) =>
  c.mail.calls
    .filter((call) => call.init.method === "POST")
    .slice(1)
    .map(({ init }) => ({
      key: new Headers(init.headers).get("Idempotency-Key"),
      message: JSON.parse(init.body as string) as Record<string, string>,
    }));

export function signNotice(secret: string, body: string, at = Date.now()) {
  const stamp = String(Math.floor(at / 1000));
  const key = Buffer.from(secret.slice("whsec_".length), "base64");
  const mac = createHmac("sha256", key).update(`msg_1.${stamp}.${body}`).digest("base64");
  return { "svix-id": "msg_1", "svix-timestamp": stamp, "svix-signature": `v1,${mac}` };
}

// A mail notice as Resend posts it: no sign-in, no Origin and no email text.
export function postNotice(
  app: App,
  body: string,
  headers: Record<string, string> = signNotice(app.env.RESEND_WEBHOOK_SECRET, body),
  ip: string | null = "192.0.2.1",
) {
  const all = { ...headers, ...(ip && { "CF-Connecting-IP": ip }) };
  const request = new Request(`${SITE}/webhooks/resend`, { method: "POST", headers: all, body });
  return handle(request, app.env, { keys, fetch: app.mail.fetch });
}

// An email Resend has received, and its notice. The fake fetch then serves the email.
export function incoming(app: App, changes: Record<string, unknown> = {}) {
  const email = {
    id: "in_1",
    from: "Robin <robin@example.org>",
    to: [app.address ?? "nobody@example.com"],
    cc: [] as string[],
    bcc: [] as string[],
    subject: "Re: A customer needs help",
    text: "We are looking into it." as string | null,
    html: null as string | null,
    created_at: "2026-02-01T10:00:00.000Z",
    message_id: "<in-1@example.org>",
    headers: {} as Record<string, string>,
    authentication: { spf: "pass", dkim: "pass", dmarc: "pass" },
    ...changes,
  };
  app.mail.answer = async () => Response.json(email);
  const data = { ...email, id: undefined, text: undefined, html: undefined, email_id: email.id };
  return JSON.stringify({ type: "email.received", data });
}

export const receive = (app: App, changes: Record<string, unknown> = {}) =>
  postNotice(app, incoming(app, changes));

// A sender that passes the sender check for FORM's support address.
export const COMPANY = "Robin <robin@example.com>";

// A sent case whose company then wrote, judged `bot`, with the writer answering `writer`.
export async function botCase(writer = written("reply", "Please have a person reply."), mail = {}) {
  const c = await sentCase();
  c.mail.writer = writer;
  await receive(c, { from: COMPANY, ...mail });
  return c;
}

// What went to the company after the first email, and what went to the owner.
export const replies = (c: CaseApp) => outbox(c).filter((e) => e.key?.startsWith("reply-"));
export const alerts = (c: CaseApp) => outbox(c).filter((e) => e.key?.startsWith("alert-"));

// The open question's id, from the answer form on the case page.
export async function questionId(c: CaseApp) {
  const input = /<input[^>]*name="question"[^>]*>/.exec(await c.view())?.[0];
  return /value="([^"]+)"/.exec(input ?? "")?.[1] ?? "no-question-form";
}

export const answer = async (c: CaseApp, text: string, question?: string) =>
  c.post(`${c.path}/answer`, { question: question ?? (await questionId(c)), answer: text });

type Sample = Record<"file" | "from" | "subject" | "body" | "expected", string>;
export const samples = (folder = "samples") => {
  const url = new URL(`./fixtures/${folder}/`, import.meta.url);
  return readdirSync(url)
    .filter((file) => file.endsWith(".json"))
    .map((file) => ({ file, ...JSON.parse(readFileSync(new URL(file, url), "utf8")) }) as Sample);
};

export const later = (minutes: number) => void vi.setSystemTime(Date.now() + minutes * 60_000);

// A case about to send that kind of email: `send()` makes the app send it.
export async function aboutToSend(kind: "first" | "answer" | "follow-up") {
  if (kind === "first") {
    const c = await newCase();
    return { c, send: (): Promise<unknown> => c.approve() };
  }
  const c = await sentCase();
  if (kind === "answer") {
    c.mail.writer = written("reply", "Please have a person reply.");
    return { c, send: (): Promise<unknown> => receive(c, { from: COMPANY }) };
  }
  c.mail.answer = async () => Response.json({ id: "re_2" });
  const send = (): Promise<unknown> => {
    later(24 * 60);
    return followUpAll(c.env, c.mail.fetch);
  };
  return { c, send };
}

// A stop: the database fails at that write, until the returned function is called.
export function stopAt(app: App, event: string) {
  app.env.DB.sql.exec(`CREATE TRIGGER stop BEFORE ${event} BEGIN SELECT RAISE(ABORT, 'stop'); END`);
  return () => app.env.DB.sql.exec("DROP TRIGGER stop");
}

// Recording a send sets this column. So does a bounce.
export const RECORD_SEND = "UPDATE OF provider_id ON emails";

// A notice that an email of ours did not arrive, with text the app must never repeat.
export const failureNotice = (
  app: App,
  type: string,
  email_id: string,
  from = app.address,
  headers?: Record<string, string>,
  to = "help@example.com",
) => {
  const detail = { message: "NOTICE-TEXT", reason: "NOTICE-TEXT" };
  const data = { email_id, from, to: [to], bounce: detail, failed: detail };
  return postNotice(app, JSON.stringify({ type, data: { ...data, suppressed: detail } }), headers);
};
