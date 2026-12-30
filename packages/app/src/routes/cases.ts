import type { Env } from "../app.js";
import { caseAddress, firstEmail } from "../cases/domain.js";
import { hasForbiddenNumber } from "../cases/facts.js";
import * as store from "../cases/store.js";
import { casePage, homePage, html, newCasePage, page } from "../pages.js";

// Exactly one plain address: no name, list or line break.
const ADDRESS = /^[^\s@<>(),;:"[\]\\]+@[^\s@<>(),;:"[\]\\]+\.[^\s@<>(),;:"[\]\\]+$/;

async function readForm(request: Request) {
  const form = await request.formData().catch(() => new FormData());
  return (name: string) => {
    const value = form.get(name);
    return typeof value === "string" ? value.replace(/\r\n?/g, "\n").trim() : "";
  };
}

const NUMBER = "Leave out card and Social Security numbers.";

const refused = (message: string, status = 400) =>
  page("Not saved", html`<p>${message}</p>`, status);

async function create(request: Request, env: Env) {
  if (!env.MAIL_DOMAIN) return refused("The setting MAIL_DOMAIN is empty.", 500);
  const field = await readForm(request);
  const company = field("company");
  const support_address = field("support_address");
  const problem = field("problem");
  const facts = field("facts");
  if (!company || !problem || !ADDRESS.test(support_address)) {
    return refused("Give a company, one plain support email address and the problem.");
  }
  if (hasForbiddenNumber(`${problem}\n${facts}`)) return refused(NUMBER);
  const id = crypto.randomUUID();
  const address = caseAddress(env.MAIL_DOMAIN);
  await store.createCase(
    env.DB,
    { id, company, support_address, problem, facts, address },
    { id: crypto.randomUUID(), ...firstEmail(problem, facts) },
  );
  return new Response(null, { status: 303, headers: { Location: `/cases/${id}` } });
}

/** Every page and action. The caller has already checked sign-in and origin. */
export async function caseRoutes(request: Request, env: Env) {
  const { method } = request;
  const path = new URL(request.url).pathname;
  if (method === "GET" && path === "/") return homePage(await store.listCases(env.DB));
  if (method === "GET" && path === "/cases/new") return newCasePage();
  if (method === "POST" && path === "/cases") return create(request, env);
  const id = /^\/cases\/([^/]+)$/.exec(path)?.[1];
  const found = method === "GET" && id ? await store.getCase(env.DB, id) : null;
  if (found) return casePage(found, await store.getEmail(env.DB, found.id));
  return page("Not found", html``, 404);
}
