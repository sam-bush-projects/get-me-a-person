import { createRemoteJWKSet, type JWTVerifyGetKey } from "jose";
import { handle, type Env } from "./app.js";
import { followUpAll, runEach } from "./cases/follow-up.js";
import { recoverAll } from "./cases/recover.js";

// One per isolate, so the sign-in keys are cached between requests.
let jwks: JWTVerifyGetKey | undefined;

export default {
  fetch(request: Request, env: Env, ctx: { waitUntil(promise: Promise<unknown>): void }) {
    // Built on first use: an invalid TEAM_DOMAIN then fails the sign-in check (403).
    const keys: JWTVerifyGetKey = (header, token) => {
      jwks ??= createRemoteJWKSet(new URL(`${env.TEAM_DOMAIN}/cdn-cgi/access/certs`));
      return jwks(header, token);
    };
    // Wrapped: Workers refuse `fetch` called as a method of another object.
    const response = handle(request, env, { keys, fetch: (input, init) => fetch(input, init) });
    // Judging and alerting go on if the caller hangs up.
    ctx.waitUntil(response);
    return response;
  },
  // The cron trigger in `wrangler.jsonc`.
  async scheduled(_controller: unknown, env: Env) {
    const send: typeof fetch = (input, init) => fetch(input, init);
    // Both run; the first error is the one thrown.
    await runEach([recoverAll, followUpAll], (part) => part(env, send));
  },
};
