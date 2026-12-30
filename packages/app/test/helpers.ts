import { readdirSync, readFileSync } from "node:fs";
import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import { exportJWK, generateKeyPair, SignJWT, type JWTPayload } from "jose";
import { handle, type Env } from "../src/app.js";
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

export function testEnv(overrides: Partial<Omit<Env, "DB">> = {}) {
  return {
    DB: fakeD1(),
    TEAM_DOMAIN: "https://team.example.com",
    POLICY_AUD: "test-audience",
    OWNER_EMAIL: "owner@example.com",
    RESEND_API_KEY: "test-resend-key", // credential-scan: allow
    MAIL_DOMAIN: "mail.example.com",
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

// Resend stand-in: records every call. Set `answer` to change what it does.
export function fakeMail() {
  const mail = {
    calls: [] as { url: string; init: RequestInit }[],
    answer: async (): Promise<Response> => Response.json({ id: "re_1" }),
    fetch: async (input: string | URL | Request, init: RequestInit = {}) => {
      mail.calls.push({ url: String(input), init });
      return mail.answer();
    },
  };
  return mail;
}

// The app as the signed-in owner uses it: `get` a page, `post` a form.
export function testApp() {
  const env = testEnv();
  const mail = fakeMail();
  const token = signIn();
  async function send(path: string, fields?: Record<string, string>) {
    const headers = { "Cf-Access-Jwt-Assertion": await token, Origin: SITE };
    const body = fields && new URLSearchParams(fields);
    const init = body ? { method: "POST", headers, body } : { headers };
    return handle(new Request(SITE + path, init), env, { keys, fetch: mail.fetch });
  }
  const rows = (table: "cases" | "emails") =>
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
const unescape = (text: string) =>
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
