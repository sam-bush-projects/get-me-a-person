import { generateKeyPair } from "jose";
import { describe, expect, it } from "vitest";
import { handle } from "../src/app.js";
import { fakeMail, FORM, keys, signIn, SITE, testEnv } from "./helpers.js";

const PATHS = ["/", "/no-such-page"];
const mail = fakeMail();
const other = await generateKeyPair("RS256");

function send(
  env: ReturnType<typeof testEnv>,
  token: string | undefined,
  { path = "/", method = "GET", origin = undefined as string | undefined } = {},
  deps = { keys },
  body?: URLSearchParams,
) {
  const headers = new Headers();
  if (token) headers.set("Cf-Access-Jwt-Assertion", token);
  if (origin !== undefined) headers.set("Origin", origin);
  const request = new Request(SITE + path, { method, headers, ...(body && { body }) });
  return handle(request, env, { ...deps, fetch: mail.fetch });
}

async function expectRefused(token?: string, env = testEnv(), deps = { keys }) {
  for (const path of PATHS) {
    expect((await send(env, token, { path }, deps)).status, path).toBe(403);
  }
  expect(env.DB.calls).toBe(0);
}

describe("email-case-loop", () => {
  it.each([
    ["no", async () => undefined],
    ["an expired", () => signIn({ expires: Date.now() / 1000 - 60 })],
    ["a wrongly signed", () => signIn({ key: other.privateKey })],
    ["a wrong-audience", () => signIn({ claims: { aud: "another-app" } })],
    ["a wrong-issuer", () => signIn({ claims: { iss: SITE } })],
    ["a no-expiry", () => signIn({ expires: null })],
  ])("AC-1: %s sign-in gets 403 and no database call", async (_, token) => {
    await expectRefused(await token());
  });

  it("AC-1: a failed key fetch gets 403 and no database call", async () => {
    const failing = async () => Promise.reject(new Error("no keys"));
    await expectRefused(await signIn(), testEnv(), { keys: failing });
  });

  it("AC-1: a valid sign-in for another email gets 403", async () => {
    const claims = { email: "someone@example.com" };
    await expectRefused(await signIn({ claims }));
  });

  it.each([
    ["TEAM_DOMAIN", "iss"],
    ["POLICY_AUD", "aud"],
    ["OWNER_EMAIL", "email"],
  ])("AC-1: an empty %s gets 403 for a matching token", async (name, claim) => {
    const token = await signIn({ claims: { [claim]: "" } });
    await expectRefused(token, testEnv({ [name]: "" }));
  });

  it.each([
    ["a foreign", "https://evil.example.net"],
    ['a "null"', "null"],
    ["a missing", undefined],
  ])("AC-1: a post with %s Origin gets 403", async (_, origin) => {
    const env = testEnv();
    const token = await signIn();
    for (const path of PATHS) {
      for (const method of ["POST", "DELETE"]) {
        const response = await send(env, token, { path, method, origin });
        expect(response.status, `${method} ${path}`).toBe(403);
      }
    }
    expect(env.DB.calls).toBe(0);
  });

  it("AC-1: a post from the site's own Origin passes that check", async () => {
    const token = await signIn();
    for (const path of PATHS) {
      const post = { path, method: "POST", origin: SITE };
      expect((await send(testEnv(), token, post)).status, path).toBe(404);
    }
  });

  it.each([
    ["GET", "/cases/new"],
    ["POST", "/cases"],
    ["GET", "/cases/c1"],
    ["POST", "/cases/c1/approve"],
  ])("AC-1: %s %s without a sign-in gets 403", async (method, path) => {
    const env = testEnv();
    const body = method === "POST" ? new URLSearchParams(FORM) : undefined;
    const post = { path, method, origin: SITE };
    expect((await send(env, undefined, post, { keys }, body)).status).toBe(403);
    expect([env.DB.calls, mail.calls.length]).toEqual([0, 0]);
  });

  it("AC-1: a mail notice needs no sign-in, only its signature", async () => {
    const env = testEnv();
    const post = { path: "/webhooks/resend", method: "POST" };
    expect((await send(env, undefined, post)).status).toBe(400);
    expect(env.DB.calls).toBe(0);
  });

  it.each([
    ["GET", "/webhooks/resend"],
    ["POST", "/webhooks/resend/"],
  ])("AC-1: %s %s without a sign-in still gets 403", async (method, path) => {
    const env = testEnv();
    expect((await send(env, undefined, { path, method, origin: SITE })).status).toBe(403);
    expect(env.DB.calls).toBe(0);
  });

  it("AC-1: the owner, in any letter case, is served the case list", async () => {
    const env = testEnv();
    env.DB.sql.exec(`INSERT INTO cases
      (id, company, support_address, problem, facts, address, state, created_at)
      VALUES ('c1', 'Example Widgets', 'help@example.com', 'Late order',
        'Order 1234', 'case-abc@example.org', 'draft', '2026-01-01T00:00:00Z')`);
    const claims = { email: "Owner@Example.COM" };

    const response = await send(env, await signIn({ claims }));

    expect(response.status).toBe(200);
    expect(await response.text()).toContain("Example Widgets");
    const { headers } = response;
    expect(headers.get("Referrer-Policy")).toBe("same-origin");
    expect(headers.get("Cache-Control")).toBe("no-store");
    const csp = headers.get("Content-Security-Policy");
    expect(csp).toContain("default-src 'none'");
    expect(csp).toContain("frame-ancestors 'none'");
  });
});
