import type { Env } from "../app.js";
import { deliver } from "../cases/deliver.js";
import {
  canGoOn,
  caseAddress,
  firstEmail,
  isPlainAddress,
  namesAddress,
  takeOverDraft,
  threadHeaders,
} from "../cases/domain.js";
import { hasForbiddenNumber } from "../cases/facts.js";
import { answerQuestion } from "../cases/handle-email.js";
import * as store from "../cases/store.js";
import { casePage, homePage, html, newCasePage, page } from "../pages.js";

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
  if (!company || !problem || !isPlainAddress(support_address)) {
    return refused("Give a company, one plain support email address and the problem.");
  }
  if (hasForbiddenNumber(`${problem}\n${facts}`)) return refused(NUMBER);
  const id = crypto.randomUUID();
  const address = caseAddress(env.MAIL_DOMAIN);
  await store.createCase(
    env.DB,
    { id, company, support_address, problem, facts, address, site: new URL(request.url).origin },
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
  if (!email) return toCase(c.id);
  if (await store.claimDraft(env.DB, email.id, body)) {
    const { origin } = new URL(request.url);
    await deliver(env, send, origin, c, { ...email, body });
  } else if ((await store.getEmail(env.DB, c.id))?.state === "draft") {
    return refused(LIMIT, 429);
  }
  return toCase(c.id);
}

// Saves the answer to the open question as a fact, then goes on.
async function answer(request: Request, env: Env, send: typeof fetch, c: store.Case) {
  const missing = missingSetting(env);
  if (missing) return missing;
  const field = await readForm(request);
  const id = field("question");
  const text = field("answer");
  if (!text) return refused("The answer is empty.");
  if (hasForbiddenNumber(`${c.problem}\n${c.facts}\n${text}`)) return refused(NUMBER);
  if (await store.claimAnswer(env.DB, c.id, id, text)) {
    await answerQuestion(env, send, new URL(request.url).origin, c.id, id);
  } else if (!(await store.listQuestions(env.DB, c.id)).some((q) => q.id === id && q.answer)) {
    return refused("This question is no longer open. Nothing was saved.", 409);
  }
  return toCase(c.id);
}

// Sends the owner's approved message to the person who replied, once.
async function takeOver(request: Request, env: Env, send: typeof fetch, c: store.Case) {
  const missing = missingSetting(env);
  if (missing) return missing;
  const replies = await store.listReplies(env.DB, c.id);
  const answers = await store.listAnswers(env.DB, c.id);
  const draft = takeOverDraft(c, replies, answers, env.OWNER_EMAIL);
  if (!draft) return toCase(c.id);
  const field = await readForm(request);
  const body = field("body");
  if (!body) return refused("The email is empty.");
  if (hasForbiddenNumber(body)) return refused(NUMBER);
  if (!namesAddress(body, env.OWNER_EMAIL)) {
    return refused("Keep your own email address in the message.");
  }
  if (field("to") !== draft.to_address) {
    return refused(
      "The address to write to has changed. Nothing was sent. Go back and check it.",
      409,
    );
  }
  const email = { ...draft, id: `take-over-${c.id}`, body };
  if (await store.claimTakeOver(env.DB, c.id, email)) {
    const { origin } = new URL(request.url);
    await deliver(env, send, origin, c, email, threadHeaders(draft.thread));
  } else if (!(await store.listAnswers(env.DB, c.id)).some((a) => a.take_over)) {
    return refused(LIMIT, 429);
  }
  return toCase(c.id);
}

// Sends nothing.
async function markPerson(request: Request, env: Env, c: store.Case) {
  await store.markPerson(env.DB, c.id, (await readForm(request))("email"));
  return toCase(c.id);
}

// Deletes the case and keeps its outcome. A case that is already gone is not an error.
async function close(request: Request, env: Env, id: string) {
  if ((await readForm(request))("confirm") !== "yes") {
    return refused("Tick the box to close the case. Nothing was deleted.");
  }
  if (!(await store.closeCase(env.DB, id)) && (await store.getCase(env.DB, id))) {
    return refused("An email is being sent. Nothing was deleted. Try again later.", 409);
  }
  return new Response(null, { status: 303, headers: { Location: "/" } });
}

// Sends nothing. When it is not allowed, the case page shows why there is no button.
async function wait(env: Env, c: store.Case) {
  const email = await store.getEmail(env.DB, c.id);
  if (email && canGoOn(c.state, email)) await store.goOn(env.DB, c.id);
  return toCase(c.id);
}

/** Every page and action. The caller has already checked sign-in and origin. */
export async function caseRoutes(request: Request, env: Env, send: typeof fetch) {
  const { method } = request;
  const path = new URL(request.url).pathname;
  if (method === "GET" && path === "/") {
    return homePage(await store.listCases(env.DB), await store.listClosed(env.DB));
  }
  if (method === "GET" && path === "/cases/new") return newCasePage();
  if (method === "POST" && path === "/cases") return create(request, env);
  const [, id, action] =
    /^\/cases\/([^/]+)(\/approve|\/wait|\/answer|\/take-over|\/person|\/close)?$/.exec(path) ?? [];
  if (id && method === "POST" && action === "/close") return close(request, env, id);
  const found = id ? await store.getCase(env.DB, id) : null;
  if (found && method === "GET" && !action) {
    const email = await store.getEmail(env.DB, found.id);
    if (!email) return page("Not found", html``, 404);
    const replies = await store.listReplies(env.DB, found.id);
    const answers = await store.listAnswers(env.DB, found.id);
    const open = (await store.listQuestions(env.DB, found.id)).find((q) => q.answer === null);
    const followUps = await store.listFollowUps(env.DB, found.id);
    const draft = takeOverDraft(found, replies, answers, env.OWNER_EMAIL);
    return casePage(found, email, followUps, replies, answers, open, draft);
  }
  if (found && method === "POST" && action === "/approve") {
    return approve(request, env, send, found);
  }
  if (found && method === "POST" && action === "/answer") {
    return answer(request, env, send, found);
  }
  if (found && method === "POST" && action === "/wait") return wait(env, found);
  if (found && method === "POST" && action === "/take-over") {
    return takeOver(request, env, send, found);
  }
  if (found && method === "POST" && action === "/person") return markPerson(request, env, found);
  return page("Not found", html``, 404);
}
