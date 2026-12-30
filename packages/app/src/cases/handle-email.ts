// What happens to one new email on one case.
import { judge } from "../ai/judge.js";
import { writeReply } from "../ai/write-reply.js";
import type { Env } from "../app.js";
import { alertOwner } from "../email/alerts.js";
import { deliver } from "./deliver.js";
import {
  isFromCompany,
  MAX_REPLIES_PER_CASE,
  NO_TEXT,
  OWN_ADDRESS,
  ownAddressMessage,
  senderAddress,
  STUCK,
  UNSURE_QUESTION,
} from "./domain.js";
import { unknownDetails } from "./reply-check.js";
import * as store from "./store.js";

// A bot email that came while the case needed the owner.
const HELD = "Not answered: the case needs you.";
const NEEDS_YOU = "A bot replied and the app needs you.";
const HAPPENED = {
  bot: NEEDS_YOU,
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
  const { verdict, note, ownAddress } =
    reply.body === NO_TEXT
      ? { verdict: "unsure" as const, note: "There was no text to check.", ownAddress: false }
      : await judge(send, env.ANTHROPIC_API_KEY, reply);
  await store.recordVerdict(env.DB, caseId, reply.email_id, verdict, note);
  if (ownAddress) {
    await store.recordOutcome(env.DB, caseId, reply.email_id, OWN_ADDRESS, true);
    return alert(HAPPENED[verdict], `${note}\n\n${OWN_ADDRESS}\n\n${ownAddressMessage(c)}`);
  }
  if (verdict === "unsure") {
    await store.askQuestion(env.DB, caseId, reply.email_id, UNSURE_QUESTION);
    return alert(HAPPENED.unsure, `${note}\n\n${UNSURE_QUESTION}`);
  }
  if (verdict !== "bot") return alert(HAPPENED[verdict], note);
  const why = await answerBot(env, send, origin, c, reply);
  if (why) await alert(NEEDS_YOU, why);
}

// After claimAnswer(): answers the email the question was about, or the last one held since.
export async function answerQuestion(
  env: Env,
  send: typeof fetch,
  origin: string,
  caseId: string,
  questionId: string,
) {
  const c = (await store.getCase(env.DB, caseId))!;
  const question = (await store.listQuestions(env.DB, caseId)).find((q) => q.id === questionId)!;
  const replies = await store.listReplies(env.DB, caseId);
  const asked = replies.find((r) => r.email_id === question.email_id)!;
  const held = replies.filter((r) => r.outcome === HELD && r.received_at >= asked.received_at);
  const reply = held.at(-1) ?? asked;
  if (reply !== asked) {
    // No outcome until it is handled, so it is found if handling stops.
    await store.recordOutcome(env.DB, caseId, reply.email_id, null);
    await store.recordOutcome(env.DB, caseId, asked.email_id, "Taken up with a later email.");
  }
  const why = await answerBot(env, send, origin, c, reply);
  if (!why) return;
  const link = `${origin}/cases/${caseId}`;
  await alertOwner(send, env, { c, reply, what: NEEDS_YOU, note: why, link, questionId });
}

// Records what became of a bot's email. Returns why the owner is needed, or nothing.
async function answerBot(
  env: Env,
  send: typeof fetch,
  origin: string,
  c: store.Case,
  reply: store.NewReply,
) {
  const record = (outcome: string, needsOwner = false) =>
    store.recordOutcome(env.DB, c.id, reply.email_id, outcome, needsOwner);
  const askOwner = async (why: string) => {
    await record(why, true);
    return why;
  };
  const answers = await store.listAnswers(env.DB, c.id);
  if (answers.length >= MAX_REPLIES_PER_CASE) return askOwner(STUCK);
  const before = (await store.listReplies(env.DB, c.id)).filter(
    (r) => r.email_id !== reply.email_id && r.received_at <= reply.received_at,
  );
  const theirs = before.filter((r) => isFromCompany(r, c.support_address));
  const first = await store.getEmail(env.DB, c.id);
  const ours = [first, ...answers].filter((e) => e.state !== "failed");
  const earlier = [
    ...theirs.map((r) => ({ from: "company" as const, at: r.received_at, text: r.body })),
    ...ours.map((e) => ({ from: "us" as const, at: e.claimed_at!, text: e.body })),
  ].sort((a, b) => a.at.localeCompare(b.at));
  const answered = (await store.listQuestions(env.DB, c.id)).flatMap((q) =>
    q.answer === null ? [] : [{ question: q.question, answer: q.answer }],
  );
  const { action, text } = await writeReply(send, env.ANTHROPIC_API_KEY, {
    problem: c.problem,
    facts: c.facts,
    earlier,
    answered,
    email: { from: reply.from_address, subject: reply.subject, body: reply.body },
  });
  if (action === "none") return record("No answer needed.");
  if (action === "failed") return askOwner(`Not answered. ${text}`);
  const to = senderAddress(reply.from_address);
  if (!to || !isFromCompany(reply, c.support_address)) {
    return askOwner("Not answered: the app can't tell that this email came from the company.");
  }
  if (action === "ask") {
    await store.askQuestion(env.DB, c.id, reply.email_id, text);
    await record("Asked you.");
    return text;
  }
  const sources = [...theirs, reply].flatMap((r) => [r.subject, r.body]);
  if (unknownDetails(text, [c.problem, c.facts, ...sources]).length) {
    return askOwner("Not answered: the written reply held a detail you did not give.");
  }
  const email = {
    id: `reply-${c.id}-${reply.email_id}`,
    to_address: to,
    subject: /^re: /i.test(reply.subject) ? reply.subject : `Re: ${reply.subject}`,
    body: text,
  };
  if (!(await store.claimReply(env.DB, c.id, { ...email, answers: reply.email_id }))) {
    // The case may have changed while the AI wrote. The owner already knows why.
    const { state } = (await store.getCase(env.DB, c.id))!;
    if (state === "person") return record("Not answered: a person replied.");
    if (state === "needs_you") return record(HELD);
    const sent = (await store.listAnswers(env.DB, c.id)).length;
    if (sent >= MAX_REPLIES_PER_CASE) return askOwner(STUCK);
    return askOwner("Not answered: the daily limit of emails was reached.");
  }
  await record("Answered below.");
  const last = reply.thread.split(" ").at(-1)!;
  const headers = last ? { References: reply.thread, "In-Reply-To": last } : undefined;
  await deliver(env, send, origin, c, email, headers);
}
