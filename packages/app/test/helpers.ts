import { readdirSync, readFileSync } from "node:fs";
import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import { exportJWK, generateKeyPair, SignJWT, type JWTPayload } from "jose";
import type { Env } from "../src/app.js";
import type { Db } from "../src/db.js";

const MIGRATIONS = new URL("../migrations/", import.meta.url);

// D1 stand-in: the real migrations in memory. `calls` counts what the app asked for.
export function fakeD1() {
  const sql = new DatabaseSync(":memory:");
  for (const file of readdirSync(MIGRATIONS).sort()) {
    sql.exec(readFileSync(new URL(file, MIGRATIONS), "utf8"));
  }
  const statement = (query: string, values: SQLInputValue[] = []) => ({
    bind: (...next: SQLInputValue[]) => statement(query, next),
    first: async () => sql.prepare(query).get(...values) ?? null,
    all: async () => ({ results: sql.prepare(query).all(...values) }),
    run: async () => ({
      meta: { changes: Number(sql.prepare(query).run(...values).changes) },
    }),
  });
  const db = {
    sql, // for seeding and checking; not counted
    calls: 0,
    prepare(query: string) {
      db.calls++;
      return statement(query);
    },
  };
  return db as typeof db & Db;
}

export function testEnv(overrides: Partial<Omit<Env, "DB">> = {}) {
  return {
    DB: fakeD1(),
    TEAM_DOMAIN: "https://team.example.com",
    POLICY_AUD: "test-audience",
    OWNER_EMAIL: "owner@example.com",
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
