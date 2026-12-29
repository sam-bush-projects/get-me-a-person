import type { JWTVerifyGetKey } from "jose";
import { isOwner, isSameOrigin, type OwnerSettings } from "./auth/access.js";
import { listCases } from "./cases/store.js";
import type { Db } from "./db.js";
import { html, page } from "./pages.js";

export interface Env extends OwnerSettings {
  DB: Db;
}

export async function handle(request: Request, env: Env, deps: { keys: JWTVerifyGetKey }) {
  // Sign-in and origin come before any route.
  if (!(await isOwner(request, env, deps.keys)) || !isSameOrigin(request)) {
    return page("Forbidden", html``, 403);
  }
  if (request.method === "GET" && new URL(request.url).pathname === "/") {
    const cases = await listCases(env.DB);
    const items = cases.map((c) => html`<li>${c.company} (${c.state})</li>`);
    return page(
      "Your cases",
      cases.length
        ? html`<ul>
            ${items}
          </ul>`
        : html`<p>No cases yet.</p>`,
    );
  }
  return page("Not found", html``, 404);
}
