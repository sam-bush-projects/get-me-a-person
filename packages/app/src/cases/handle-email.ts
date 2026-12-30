// What happens to one new email on one case.
import { judge } from "../ai/judge.js";
import { writeReply } from "../ai/write-reply.js";
import type { Env } from "../app.js";
import { alertOwner } from "../email/alerts.js";
import { isFromCompany, NO_TEXT } from "./domain.js";
import { unknownDetails } from "./reply-check.js";
import * as store from "./store.js";

const HAPPENED = {
  person: "A person replied.",
  unsure: "A reply may be from a person.",
  failed: "A reply could not be checked.",
};

export async function handleReply(
  env: Env,
  send: typeof fetch,
  origin: string,
  caseId: string,
  reply: store.NewReply,
) {
  // Until the first email is approved, nobody has the case's address.
  if ((await store.getEmail(env.DB, caseId)).state === "draft") return;
  const c = (await store.getCase(env.DB, caseId))!;
  const alert = (what: string, note: string) =>
    alertOwner(send, env, { c, reply, what, note, link: `${origin}/cases/${caseId}` });
  if (c.state === "person") return alert("Another email arrived after a person replied.", "");
  const { verdict, note } =
    reply.body === NO_TEXT
      ? { verdict: "unsure" as const, note: "There was no text to check." }
      : await judge(send, env.ANTHROPIC_API_KEY, reply);
  await store.recordVerdict(env.DB, caseId, reply.email_id, verdict, note);
  if (verdict !== "bot") return alert(HAPPENED[verdict], note);
  const why = await answerBot(env, send, c, reply);
  if (why) await alert("A bot replied and the app needs you.", why);
}

// Records what became of a bot's email. Returns why the owner is needed, or nothing.
async function answerBot(env: Env, send: typeof fetch, c: store.Case, reply: store.NewReply) {
  const askOwner = async (why: string) => {
    await store.recordOutcome(env.DB, c.id, reply.email_id, why, true);
    return why;
  };
  const theirs = (await store.listReplies(env.DB, c.id)).filter(
    (r) =>
      r.email_id !== reply.email_id &&
      r.received_at <= reply.received_at &&
      isFromCompany(r, c.support_address),
  );
  const first = await store.getEmail(env.DB, c.id);
  const earlier = [
    { from: "us" as const, text: first.body },
    ...theirs.map((r) => ({ from: "company" as const, text: r.body })),
  ];
  const { action, text } = await writeReply(send, env.ANTHROPIC_API_KEY, {
    problem: c.problem,
    facts: c.facts,
    earlier,
    email: { from: reply.from_address, subject: reply.subject, body: reply.body },
  });
  if (action === "none") {
    await store.recordOutcome(env.DB, c.id, reply.email_id, "No answer needed.", false);
    return;
  }
  if (action === "failed") return askOwner(`Not answered. ${text}`);
  if (!isFromCompany(reply, c.support_address)) {
    return askOwner("Not answered: the app can't tell that this email came from the company.");
  }
  if (action === "ask") return askOwner(text);
  const sources = [...theirs, reply].flatMap((r) => [r.subject, r.body]);
  if (unknownDetails(text, [c.problem, c.facts, ...sources]).length) {
    return askOwner("Not answered: the written reply held a detail you did not give.");
  }
  // Slice 9 sends it here.
  return askOwner("Not answered: a reply was written, but the app can't send replies yet.");
}
