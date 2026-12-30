import type { JWTVerifyGetKey } from "jose";
import { isOwner, isSameOrigin, type OwnerSettings } from "./auth/access.js";
import type { Db } from "./db.js";
import { html, page } from "./pages.js";
import { caseRoutes } from "./routes/cases.js";

export interface Env extends OwnerSettings {
  DB: Db;
  RESEND_API_KEY: string;
  MAIL_DOMAIN: string;
}

export async function handle(
  request: Request,
  env: Env,
  deps: { keys: JWTVerifyGetKey; fetch: typeof fetch },
) {
  // Sign-in and origin come before any route.
  if (!(await isOwner(request, env, deps.keys)) || !isSameOrigin(request)) {
    return page("Forbidden", html``, 403);
  }
  return caseRoutes(request, env, deps.fetch);
}
