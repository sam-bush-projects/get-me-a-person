import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { generateKeyPair } from "jose";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { aboutToSend, newCase, outbox, publicJwk, RECORD_SEND } from "./helpers.js";
import { sentCase, signIn, stopAt, testEnv } from "./helpers.js";

// Stands in for the team domain: the public key, at the Access certs path only.
const server = createServer(async (request, response) => {
  if (request.url !== "/cdn-cgi/access/certs") return void response.writeHead(404).end();
  response.end(JSON.stringify({ keys: [await publicJwk()] }));
});
let domain: string;
beforeAll(async () => {
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  domain = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => void server.close());
// The worker caches its key set per module, so each test loads a fresh one.
beforeEach(() => vi.resetModules());

async function serve(teamDomain: string, key?: CryptoKey) {
  const { default: worker } = await import("../src/worker.js");
  const token = await signIn({ claims: { iss: teamDomain }, ...(key && { key }) });
  const headers = { "Cf-Access-Jwt-Assertion": token };
  const request = new Request("https://app.example.com/", { headers });
  const waited: Promise<unknown>[] = [];
  const ctx = { waitUntil: (promise: Promise<unknown>) => void waited.push(promise) };
  const response = await worker.fetch(request, testEnv({ TEAM_DOMAIN: teamDomain }), ctx);
  return { response, waited };
}
const statusFor = async (...args: Parameters<typeof serve>) =>
  (await serve(...args)).response.status;

// The cron run, that many hours from now.
async function hourly(c: Awaited<ReturnType<typeof newCase>>, hours: number) {
  const { default: worker } = await import("../src/worker.js");
  vi.useFakeTimers({ toFake: ["Date"], now: Date.now() + hours * 3_600_000 });
  vi.stubGlobal("fetch", c.mail.fetch);
  try {
    await worker.scheduled({}, c.env);
  } finally {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  }
}

describe("email-case-loop", () => {
  it("AC-1: the worker serves the owner, checked against the team's published keys", async () => {
    expect(await statusFor(domain)).toBe(200);
  });

  it("AC-7: the worker keeps working on a request after the caller hangs up", async () => {
    const { response, waited } = await serve(domain);
    expect(waited).toHaveLength(1);
    expect(await waited[0]).toBe(response);
  });

  it("AC-13: the hourly run sends what is due", async () => {
    const c = await sentCase();
    await hourly(c, 25);

    expect(outbox(c).map((e) => e.message.to)).toEqual([["help@example.com"]]);
    const config = readFileSync(new URL("../wrangler.jsonc", import.meta.url), "utf8");
    expect(config).toContain('"triggers": { "crons": ["0 * * * *"] }');
  });

  it("AC-14: the hourly run picks up a stopped send, and follows up even if that fails", async () => {
    const { c, send } = await aboutToSend("first");
    let restart = stopAt(c, RECORD_SEND);
    await expect(send()).rejects.toThrow("stop");
    restart();
    const other = await newCase(c);
    await other.approve();
    restart = stopAt(c, `${RECORD_SEND} WHEN NEW.case_id = '${c.id}'`);
    await expect(hourly(c, 25)).rejects.toThrow("stop");
    const followUps = outbox(c).filter((e) => e.key?.startsWith("follow-up-"));
    expect(followUps.map((e) => e.message.from)).toEqual([other.address]);
    restart();
    await hourly(c, 26);
    expect(c.rows("emails").find((e) => e.case_id === c.id)!.state).toBe("uncertain");
  });

  it("AC-14: when both parts of the hourly run fail, the recovery's error shows", async () => {
    const { c, send } = await aboutToSend("first");
    const restart = stopAt(c, RECORD_SEND);
    await expect(send()).rejects.toThrow("stop");
    restart();
    await (await newCase(c)).approve();
    stopAt(c, `${RECORD_SEND} WHEN NEW.case_id = '${c.id}'`);
    c.env.DB.sql.exec(
      "CREATE TRIGGER later BEFORE INSERT ON emails BEGIN SELECT RAISE(ABORT, 'follow-up'); END",
    );
    await expect(hourly(c, 25)).rejects.toThrow("stop");
  });

  it("AC-1: the worker refuses a token signed by another key", async () => {
    const other = await generateKeyPair("RS256");
    expect(await statusFor(domain, other.privateKey)).toBe(403);
  });

  it("AC-1: the worker answers 403, not a crash, for an invalid TEAM_DOMAIN", async () => {
    expect(await statusFor("not a url")).toBe(403);
  });
});
