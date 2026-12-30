import type { JWTVerifyGetKey } from "jose";
import { isOwner, isSameOrigin, type OwnerSettings } from "./auth/access.js";
import type { Db } from "./db.js";
import { html, page } from "./pages.js";
import { caseRoutes } from "./routes/cases.js";
import { inbound } from "./routes/inbound.js";

export interface Env extends OwnerSettings {
  DB: Db;
  RESEND_API_KEY: string;
  MAIL_DOMAIN: string;
  ANTHROPIC_API_KEY: string;
  RESEND_WEBHOOK_SECRET: string;
  NOTICE_LIMIT: { limit(options: { key: string }): Promise<{ success: boolean }> };
}

export async function handle(
  request: Request,
  env: Env,
  deps: { keys: JWTVerifyGetKey; fetch: typeof fetch },
) {
  // The mail notice is the one route before sign-in.
  if (request.method === "POST" && new URL(request.url).pathname === "/webhooks/resend") {
    return inbound(request, env, deps.fetch);
  }
  // Sign-in and origin come before any other route.
  if (!(await isOwner(request, env, deps.keys)) || !isSameOrigin(request)) {
    return page("Forbidden", html``, 403);
  }
  return caseRoutes(request, env, deps.fetch);
}
