// What happens to one new email on one case.
import { judge } from "../ai/judge.js";
import { writeReply } from "../ai/write-reply.js";
import type { Env } from "../app.js";
import { alertOwner } from "../email/alerts.js";
import { deliver } from "./deliver.js";
import {
  isFromCompany,
  lastWriter,
  MAX_REPLIES_PER_CASE,
  NO_TEXT,
  OWN_ADDRESS,
  ownAddressMessage,
  replySubject,
  STUCK,
  threadHeaders,
  UNSURE_QUESTION,
} from "./domain.js";
import { unknownDetails } from "./reply-check.js";
import * as store from "./store.js";

// A bot email that came while the case needed the owner.
const HELD = "Not answered: the case needs you.";
const AFTER_PERSON = "Not answered: a person replied.";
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
  again?: string,
) {
  // Until the first email is approved, nobody has the case's address.
  const first = await store.getEmail(env.DB, caseId);
  const c = await store.getCase(env.DB, caseId);
  // No case: it was closed meanwhile.
  if (!first || !c || first.state === "draft") return;
  const alert = (what: string, note: string, key = again) =>
    alertOwner(send, env, { c, reply, what, note, link: `${origin}/cases/${caseId}`, again: key });
  // Its text never changes, so every recovery uses one key.
  if (c.state === "person") {
    return alert("Another email arrived after a person replied.", "", again && "again");
  }
  const { verdict, note, ownAddress } =
    reply.body === NO_TEXT
      ? { verdict: "unsure" as const, note: "There was no text to check.", ownAddress: false }
      : await judge(send, env.ANTHROPIC_API_KEY, reply);
  const outcome = ownAddress ? OWN_ADDRESS : undefined;
  await store.recordVerdict(env.DB, caseId, reply.email_id, verdict, note, outcome);
  if (ownAddress) {
    return alert(HAPPENED[verdict], `${note}\n\n${OWN_ADDRESS}\n\n${ownAddressMessage(c)}`);
  }
  if (verdict === "unsure") {
    return alert(HAPPENED.unsure, `${note}\n\n${UNSURE_QUESTION}`);
  }
  if (verdict !== "bot") return alert(HAPPENED[verdict], note);
  await resumeAndAnswer(env, send, origin, c, reply, again);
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
  await answerHeld(env, send, origin, c, asked, questionId);
}

// Answers a bot email, or the last one held after it, and alerts if the owner is needed.
export async function answerHeld(
  env: Env,
  send: typeof fetch,
  origin: string,
  c: store.Case,
  asked: store.Reply,
  again: string,
) {
  const replies = await store.listReplies(env.DB, c.id);
  const held = replies.filter((r) => r.outcome === HELD && r.received_at >= asked.received_at);
  const reply = held.at(-1) ?? asked;
  if (reply !== asked) await store.takeUp(env.DB, c.id, asked.email_id, reply.email_id);
  await resumeAndAnswer(env, send, origin, c, reply, again);
}

async function resumeAndAnswer(
  env: Env,
  send: typeof fetch,
  origin: string,
  c: store.Case,
  reply: store.NewReply,
  again?: string,
) {
  // Before answering: only a `waiting` case gets an automatic reply.
  if (isFromCompany(reply, c.support_address)) await store.resume(env.DB, c.id);
  const why = await answerBot(env, send, origin, c, reply);
  if (!why) return;
  const link = `${origin}/cases/${c.id}`;
  await alertOwner(send, env, { c, reply, what: NEEDS_YOU, note: why, link, again });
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
  // One left unfinished can be taken up after a person replied.
  if (c.state === "person") return record(AFTER_PERSON);
  const answers = await store.listAnswers(env.DB, c.id);
  if (answers.length >= MAX_REPLIES_PER_CASE) return askOwner(STUCK);
  const replies = await store.listReplies(env.DB, c.id);
  const questions = await store.listQuestions(env.DB, c.id);
  // An older email, handled late, is held behind the question about a newer one.
  if (store.asksAboutNewer(questions, replies, reply)) return record(HELD);
  const before = replies.filter(
    (r) => r.email_id !== reply.email_id && r.received_at <= reply.received_at,
  );
  const theirs = before.filter((r) => isFromCompany(r, c.support_address));
  const first = await store.getEmail(env.DB, c.id);
  // Closed while the email was judged.
  if (!first) return;
  const followUps = await store.listFollowUps(env.DB, c.id);
  const ours = [first, ...answers, ...followUps].filter(
    (e) => e.claimed_at && e.state !== "failed",
  );
  const earlier = [
    ...theirs.map((r) => ({ from: "company" as const, at: r.received_at, text: r.body })),
    ...ours.map((e) => ({ from: "us" as const, at: e.claimed_at!, text: e.body })),
  ].sort((a, b) => a.at.localeCompare(b.at));
  const answered = questions.flatMap((q) =>
    q.answer === null ? [] : [{ question: q.question, answer: q.answer }],
  );
  const { action, text } = await writeReply(send, env.ANTHROPIC_API_KEY, {
    problem: c.problem,
    facts: c.facts,
    earlier,
    answered,
    email: { from: reply.from_address, subject: reply.subject, body: reply.body },
  });
  // The case may be closed by now, or the owner may have said that a person wrote it.
  const written = await store.getCase(env.DB, c.id);
  if (!written) return;
  if (written.state === "person") return record(AFTER_PERSON);
  if (action === "none") return record("No answer needed.");
  if (action === "failed") return askOwner(`Not answered. ${text}`);
  if (!isFromCompany(reply, c.support_address)) {
    return askOwner("Not answered: the app can't tell that this email came from the company.");
  }
  if (action === "ask") {
    // False: a newer email's question was saved while the AI wrote.
    return (await store.askQuestion(env.DB, c.id, reply.email_id, text)) ? text : record(HELD);
  }
  const sources = [...theirs, reply].flatMap((r) => [r.subject, r.body]);
  if (unknownDetails(text, [c.problem, c.facts, ...sources]).length) {
    return askOwner("Not answered: the written reply held a detail you did not give.");
  }
  const email = {
    id: `reply-${c.id}-${reply.email_id}`,
    to_address: lastWriter(replies, c.support_address),
    subject: replySubject(reply.subject),
    body: text,
  };
  if (!(await store.claimReply(env.DB, c.id, { ...email, answers: reply.email_id }))) {
    // The case may have changed while the AI wrote. The owner already knows why.
    const state = (await store.getCase(env.DB, c.id))?.state;
    if (!state) return;
    if (state === "person") return record(AFTER_PERSON);
    if (state === "needs_you") return record(HELD);
    const sent = (await store.listAnswers(env.DB, c.id)).length;
    if (sent >= MAX_REPLIES_PER_CASE) return askOwner(STUCK);
    return askOwner("Not answered: the daily limit of emails was reached.");
  }
  await deliver(env, send, origin, c, email, threadHeaders(reply.thread));
}
