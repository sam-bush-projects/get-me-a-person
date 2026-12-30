import { createRemoteJWKSet, type JWTVerifyGetKey } from "jose";
import { handle, type Env } from "./app.js";

// One per isolate, so the sign-in keys are cached between requests.
let jwks: JWTVerifyGetKey | undefined;

export default {
  fetch(request: Request, env: Env) {
    // Built on first use: an invalid TEAM_DOMAIN then fails the sign-in check (403).
    const keys: JWTVerifyGetKey = (header, token) => {
      jwks ??= createRemoteJWKSet(new URL(`${env.TEAM_DOMAIN}/cdn-cgi/access/certs`));
      return jwks(header, token);
    };
    // Wrapped: Workers refuse `fetch` called as a method of another object.
    return handle(request, env, { keys, fetch: (input, init) => fetch(input, init) });
  },
};
