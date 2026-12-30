import type { Env } from "../app.js";
import { canGoOn, caseAddress, firstEmail, withAssistantLine } from "../cases/domain.js";
import { hasForbiddenNumber } from "../cases/facts.js";
import * as store from "../cases/store.js";
import { alertOwner } from "../email/alerts.js";
import { sendEmail } from "../email/resend.js";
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

const LIMIT = "Too many emails were approved in the last hour. Nothing was sent. Try again later.";

const refused = (message: string, status = 400) =>
  page("Not saved", html`<p>${message}</p>`, status);

function missingSetting(env: Env) {
  const name = (["RESEND_API_KEY", "MAIL_DOMAIN"] as const).find((key) => !env[key]);
  return name && refused(`The setting ${name} is empty.`, 500);
}

const toCase = (id: string) =>
  new Response(null, { status: 303, headers: { Location: `/cases/${id}` } });

async function create(request: Request, env: Env) {
  const missing = missingSetting(env);
  if (missing) return missing;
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
  return toCase(id);
}

async function approve(request: Request, env: Env, send: typeof fetch, c: store.Case) {
  const missing = missingSetting(env);
  if (missing) return missing;
  const body = (await readForm(request))("body");
  if (!body) return refused("The email is empty.");
  if (hasForbiddenNumber(body)) return refused(NUMBER);
  const email = await store.getEmail(env.DB, c.id);
  if (await store.claimDraft(env.DB, email.id, body)) {
    const result = await sendEmail(send, env.RESEND_API_KEY, {
      id: email.id,
      from: c.address,
      to: email.to_address,
      subject: email.subject,
      text: withAssistantLine(body),
    });
    await store.recordSend(env.DB, c.id, email.id, result);
    if (result.state !== "sent") {
      await alertOwner(send, env, {
        c,
        emailId: email.id,
        what:
          result.state === "failed" ? "Your email was not sent." : "Your email may have been sent.",
        note: result.reason,
        link: `${new URL(request.url).origin}/cases/${c.id}`,
      });
    }
  } else if ((await store.getEmail(env.DB, c.id)).state === "draft") {
    return refused(LIMIT, 429);
  }
  return toCase(c.id);
}

// Sends nothing. When it is not allowed, the case page shows why there is no button.
async function wait(env: Env, c: store.Case) {
  const email = await store.getEmail(env.DB, c.id);
  if (canGoOn(c.state, email.state)) await store.goOn(env.DB, c.id);
  return toCase(c.id);
}

/** Every page and action. The caller has already checked sign-in and origin. */
export async function caseRoutes(request: Request, env: Env, send: typeof fetch) {
  const { method } = request;
  const path = new URL(request.url).pathname;
  if (method === "GET" && path === "/") return homePage(await store.listCases(env.DB));
  if (method === "GET" && path === "/cases/new") return newCasePage();
  if (method === "POST" && path === "/cases") return create(request, env);
  const [, id, action] = /^\/cases\/([^/]+)(\/approve|\/wait)?$/.exec(path) ?? [];
  const found = id ? await store.getCase(env.DB, id) : null;
  if (found && method === "GET" && !action) {
    const email = await store.getEmail(env.DB, found.id);
    return casePage(found, email, await store.listReplies(env.DB, found.id));
  }
  if (found && method === "POST" && action === "/approve") {
    return approve(request, env, send, found);
  }
  if (found && method === "POST" && action === "/wait") return wait(env, found);
  return page("Not found", html``, 404);
}
