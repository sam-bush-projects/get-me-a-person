import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { generateKeyPair } from "jose";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { publicJwk, signIn, testEnv } from "./helpers.js";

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

async function statusFor(teamDomain: string, key?: CryptoKey) {
  const { default: worker } = await import("../src/worker.js");
  const token = await signIn({ claims: { iss: teamDomain }, ...(key && { key }) });
  const headers = { "Cf-Access-Jwt-Assertion": token };
  const request = new Request("https://app.example.com/", { headers });
  return (await worker.fetch(request, testEnv({ TEAM_DOMAIN: teamDomain }))).status;
}

describe("email-case-loop", () => {
  it("AC-1: the worker serves the owner, checked against the team's published keys", async () => {
    expect(await statusFor(domain)).toBe(200);
  });

  it("AC-1: the worker refuses a token signed by another key", async () => {
    const other = await generateKeyPair("RS256");
    expect(await statusFor(domain, other.privateKey)).toBe(403);
  });

  it("AC-1: the worker answers 403, not a crash, for an invalid TEAM_DOMAIN", async () => {
    expect(await statusFor("not a url")).toBe(403);
  });
});
