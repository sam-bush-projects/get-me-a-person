// All SQL lives here.
import type { Db } from "../db.js";
import {
  afterSend,
  afterVerdict,
  HALFWAY,
  MAX_APPROVALS_PER_HOUR,
  MAX_REPLIES_PER_CASE,
  MAX_SENDS_PER_DAY,
  UNSURE_QUESTION,
} from "./domain.js";
import type { CaseState, EmailState, SendResult, Verdict } from "./domain.js";

export interface CaseSummary {
  id: string;
  company: string;
  state: CaseState;
}

export interface Case extends CaseSummary {
  support_address: string;
  problem: string;
  facts: string;
  address: string;
  alert_failed: number;
  alert_due: string | null;
  waiting_since: string | null;
  // Our origin, for links in alerts that no request leads to.
  site: string;
}

export interface Email {
  id: string;
  to_address: string;
  subject: string;
  body: string;
  state: EmailState;
  reason: string | null;
  provider_id: string | null;
  answers: string | null;
  // 1: the owner's approved message to a person, not an automatic answer.
  take_over: number;
  created_at: string;
  claimed_at: string | null;
}

export interface Reply {
  email_id: string;
  from_address: string;
  subject: string;
  body: string;
  attachments: number;
  received_at: string;
  authenticated: number;
  // Message ids for our answer's headers, the last one theirs.
  thread: string;
  outcome: string | null;
  verdict: Verdict | null;
  note: string | null;
}

export interface ClosedCase {
  id: string;
  company: string;
  opened_at: string;
  ended_at: string;
  result: CaseState;
  replies: number;
}

export type NewReply = Omit<Reply, "verdict" | "note" | "outcome">;

export interface Question {
  id: string;
  email_id: string;
  question: string;
  answer: string | null;
}

// An open question ends when anything else needs the owner, so an answer never hides that.
const DROP_QUESTION = "DELETE FROM questions WHERE case_id = ? AND answer IS NULL";
// An email handled late leaves the question about a newer one.
const dropQuestion = (db: Db, caseId: string, emailId: string) =>
  db
    .prepare(
      `${DROP_QUESTION} AND NOT EXISTS (SELECT 1 FROM replies asked, replies mine
        WHERE asked.case_id = questions.case_id AND asked.email_id = questions.email_id
        AND mine.case_id = questions.case_id AND mine.email_id = ?
        AND asked.received_at > mine.received_at)`,
    )
    .bind(caseId, emailId);

// The same rule, to tell before the AI writes. Keep the two alike.
export function asksAboutNewer(questions: Question[], replies: Reply[], mine: NewReply) {
  const open = questions.find((q) => q.answer === null);
  const asked = replies.find((r) => r.email_id === open?.email_id);
  return asked !== undefined && asked.received_at > mine.received_at;
}

// The owner is needed, so an alert is owed from now. `person` keeps its state.
const NEEDS_OWNER = `UPDATE cases SET alert_due = ?,
  state = CASE state WHEN 'person' THEN state ELSE ? END WHERE id = ?`;
// `only` narrows it: a condition with one parameter, and that parameter.
const needsOwner = (
  db: Db,
  caseId: string,
  state: CaseState = "needs_you",
  only?: { when: string; id: string },
) =>
  db
    .prepare(only ? `${NEEDS_OWNER} AND ${only.when}` : NEEDS_OWNER)
    .bind(new Date().toISOString(), state, caseId, ...(only ? [only.id] : []));

// Only if none is open: run it after `dropQuestion()`.
const insertQuestion = (
  db: Db,
  caseId: string,
  emailId: string,
  question: string,
  id: string = crypto.randomUUID(),
) =>
  db
    .prepare(
      `INSERT INTO questions (id, case_id, email_id, question, created_at)
        SELECT ?, ?, ?, ?, ? FROM cases
        WHERE id = ? AND NOT EXISTS (SELECT 1 FROM questions WHERE case_id = ? AND answer IS NULL)`,
    )
    .bind(id, caseId, emailId, question, new Date().toISOString(), caseId, caseId);

// What started before this and is unfinished was stopped.
const halfwayAgo = () => new Date(Date.now() - HALFWAY).toISOString();

export async function listCases(db: Db) {
  const query = "SELECT id, company, state FROM cases ORDER BY created_at DESC";
  const { results } = await db.prepare(query).all();
  return results as CaseSummary[];
}

export async function createCase(
  db: Db,
  c: Omit<Case, "state" | "alert_failed" | "alert_due" | "waiting_since">,
  email: Pick<Email, "id" | "subject" | "body">,
) {
  const now = new Date().toISOString();
  await db.batch([
    db
      .prepare(
        `INSERT INTO cases
          (id, company, support_address, problem, facts, address, site, state, created_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, 'draft', ?)`,
      )
      .bind(c.id, c.company, c.support_address, c.problem, c.facts, c.address, c.site, now),
    db
      .prepare(
        `INSERT INTO emails (id, case_id, to_address, subject, body, state, created_at)
          VALUES (?, ?, ?, ?, ?, 'draft', ?)`,
      )
      .bind(email.id, c.id, c.support_address, email.subject, email.body, now),
  ]);
}

export async function getCase(db: Db, id: string) {
  return (await db.prepare("SELECT * FROM cases WHERE id = ?").bind(id).first()) as Case | null;
}

// The first email. `emails` is outgoing only: what companies send is in `replies`.
export async function getEmail(db: Db, caseId: string) {
  const query = "SELECT * FROM emails WHERE case_id = ? AND answers IS NULL AND follow_up = 0";
  return (await db.prepare(query).bind(caseId).first()) as Email | null;
}

export async function listAnswers(db: Db, caseId: string) {
  const query =
    "SELECT * FROM emails WHERE case_id = ? AND answers IS NOT NULL ORDER BY created_at";
  const { results } = await db.prepare(query).bind(caseId).all();
  return results as Email[];
}

export async function listFollowUps(db: Db, caseId: string) {
  const query = "SELECT * FROM emails WHERE case_id = ? AND follow_up = 1 ORDER BY created_at";
  const { results } = await db.prepare(query).bind(caseId).all();
  return results as Email[];
}

// Emails the owner approved in the last hour. Binds `hourAgo()`, then `MAX_APPROVALS_PER_HOUR`.
const UNDER_HOURLY_LIMIT = "(SELECT COUNT(*) FROM sends WHERE claimed_at > ? AND approved) < ?";
const hourAgo = () => new Date(Date.now() - 60 * 60 * 1000).toISOString();

// True for only one caller: the one that may send. The limit is counted in the same statement,
// so approvals at the same time can't pass it. False and still a draft: over the limit.
export async function claimDraft(db: Db, emailId: string, body: string) {
  const { meta } = await db
    .prepare(
      `UPDATE emails SET state = 'sending', body = ?, claimed_at = ?
        WHERE id = ? AND state = 'draft' AND ${UNDER_HOURLY_LIMIT}`,
    )
    .bind(body, new Date().toISOString(), emailId, hourAgo(), MAX_APPROVALS_PER_HOUR)
    .run();
  return meta.changes === 1;
}

// One row per case, so two approvals make one. True: send it. The daily limit never stops it.
export async function claimTakeOver(
  db: Db,
  caseId: string,
  email: Pick<Email, "id" | "to_address" | "subject" | "body"> & { answers: string },
) {
  const now = new Date().toISOString();
  const { meta } = await db
    .prepare(
      `INSERT INTO emails
        (id, case_id, to_address, subject, body, state, created_at, claimed_at, answers, take_over)
        SELECT ?, id, ?, ?, ?, 'sending', ?, ?, ?, 1 FROM cases
        WHERE id = ? AND state = 'person' AND ${UNDER_HOURLY_LIMIT}
        ON CONFLICT DO NOTHING`,
    )
    .bind(
      email.id,
      email.to_address,
      email.subject,
      email.body,
      now,
      now,
      email.answers,
      caseId,
      hourAgo(),
      MAX_APPROVALS_PER_HOUR,
    )
    .run();
  return meta.changes === 1;
}

// The owner says a person wrote this judged email. The open question goes with it.
export async function markPerson(db: Db, caseId: string, emailId: string) {
  const isPerson = `EXISTS (SELECT 1 FROM replies
    WHERE case_id = ? AND email_id = ? AND verdict = 'person')`;
  await db.batch([
    db
      .prepare(
        `UPDATE replies SET verdict = 'person'
          WHERE case_id = ? AND email_id = ? AND verdict <> 'person'
          AND EXISTS (SELECT 1 FROM cases WHERE id = ? AND state <> 'person')`,
      )
      .bind(caseId, emailId, caseId),
    // Never on a `person` case: an alert it owes stays owed.
    db
      .prepare(
        `UPDATE cases SET state = 'person', alert_due = NULL
          WHERE id = ? AND state <> 'person' AND ${isPerson}`,
      )
      .bind(caseId, caseId, emailId),
    db.prepare(`${DROP_QUESTION} AND ${isPerson}`).bind(caseId, caseId, emailId),
  ]);
}

// The daily limit, for every automatic email. Binds `dayAgo()`, then `MAX_SENDS_PER_DAY`.
const UNDER_DAILY_LIMIT = "(SELECT COUNT(*) FROM sends WHERE claimed_at > ?) < ?";
const dayAgo = () => new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();

// One statement, so neither a change of state nor a limit can be passed by. True: send it.
export async function claimReply(
  db: Db,
  caseId: string,
  email: Pick<Email, "id" | "to_address" | "subject" | "body"> & { answers: string },
) {
  const now = new Date().toISOString();
  const insert = db
    .prepare(
      `INSERT INTO emails
        (id, case_id, to_address, subject, body, state, created_at, claimed_at, answers)
        SELECT ?, id, ?, ?, ?, 'sending', ?, ?, ? FROM cases
        WHERE id = ? AND state IN ('draft', 'waiting')
        AND ${UNDER_DAILY_LIMIT}
        AND (SELECT COUNT(*) FROM emails WHERE case_id = ? AND answers IS NOT NULL) < ?`,
    )
    .bind(
      email.id,
      email.to_address,
      email.subject,
      email.body,
      now,
      now,
      email.answers,
      caseId,
      dayAgo(),
      MAX_SENDS_PER_DAY,
      caseId,
      MAX_REPLIES_PER_CASE,
    );
  // In the same transaction: a reply with no outcome has no email of ours.
  const answered = db
    .prepare(
      `UPDATE replies SET outcome = 'Answered below.'
        WHERE case_id = ? AND email_id = ? AND EXISTS (SELECT 1 FROM emails WHERE id = ?)`,
    )
    .bind(caseId, email.answers, email.id);
  const [inserted] = await db.batch([insert, answered]);
  return inserted!.meta.changes === 1;
}

// The id names the silence it answers, so two runs at once make one row. Null: nothing to do.
// A null `claimed_at`: the daily limit was reached, so it must not be sent.
export async function claimFollowUp(
  db: Db,
  caseId: string,
  email: Pick<Email, "id" | "to_address" | "subject" | "body">,
) {
  const now = new Date().toISOString();
  const row = await db
    .prepare(
      `INSERT INTO emails
        (id, case_id, to_address, subject, body, state, created_at, claimed_at, follow_up)
        SELECT ?, id, ?, ?, ?, 'sending', ?,
          CASE WHEN ${UNDER_DAILY_LIMIT} THEN ? END, 1
        FROM cases WHERE id = ? AND state = 'waiting'
        ON CONFLICT DO NOTHING RETURNING claimed_at`,
    )
    .bind(
      email.id,
      email.to_address,
      email.subject,
      email.body,
      now,
      dayAgo(),
      MAX_SENDS_PER_DAY,
      now,
      caseId,
    )
    .first();
  return row as { claimed_at: string | null } | null;
}

// True for only one caller, and only while the email is `sending`.
export async function recordSend(db: Db, caseId: string, emailId: string, result: SendResult) {
  const state = afterSend(result);
  const reason = result.state === "sent" ? null : result.reason;
  const providerId = result.state === "sent" ? result.providerId : null;
  const sending = "EXISTS (SELECT 1 FROM emails WHERE id = ? AND state = 'sending')";
  // `waiting` only out of `draft`: a reply judged during a slow send keeps its verdict.
  const update =
    result.state === "sent"
      ? db
          .prepare(`UPDATE cases SET state = ? WHERE id = ? AND state = 'draft' AND ${sending}`)
          .bind(state.case, caseId, emailId)
      : needsOwner(db, caseId, state.case, { when: sending, id: emailId });
  const drop =
    result.state === "sent"
      ? []
      : [db.prepare(`${DROP_QUESTION} AND ${sending}`).bind(caseId, emailId)];
  const record = db
    .prepare(
      `UPDATE emails SET state = ?, reason = ?, provider_id = ?
        WHERE id = ? AND state = 'sending'`,
    )
    .bind(state.email, reason, providerId, emailId);
  const results = await db.batch([update, ...drop, record]);
  return results.at(-1)!.meta.changes === 1;
}

export async function hasSending(db: Db, caseIds: string[]) {
  const query = `SELECT 1 FROM emails
    WHERE state = 'sending' AND case_id IN (SELECT value FROM json_each(?))`;
  return Boolean(await db.prepare(query).bind(JSON.stringify(caseIds)).first());
}

export async function findSent(db: Db, providerId: string) {
  const query = "SELECT id, case_id FROM emails WHERE provider_id = ? AND state = 'sent'";
  const row = await db.prepare(query).bind(providerId).first();
  return row as { id: string; case_id: string } | null;
}

// For a notice whose id we never got: the last unclear send to that address is the one. Null if an
// email already has the id, so a repeated notice never takes a second one.
export async function findUnclear(db: Db, caseIds: string[], providerId: string, to: string[]) {
  const query = `SELECT id, case_id FROM emails
    WHERE state = 'uncertain' AND case_id IN (SELECT value FROM json_each(?))
      AND lower(to_address) IN (SELECT lower(value) FROM json_each(?))
      AND NOT EXISTS (SELECT 1 FROM emails WHERE provider_id = ?)
    ORDER BY claimed_at DESC LIMIT 1`;
  const values = [JSON.stringify(caseIds), JSON.stringify(to), providerId];
  const row = await db
    .prepare(query)
    .bind(...values)
    .first();
  return row as { id: string; case_id: string } | null;
}

// True for only one caller: the one that tells the owner. The email changes last.
export async function recordBounce(
  db: Db,
  caseId: string,
  emailId: string,
  providerId: string,
  reason: string,
) {
  const open = "id = ? AND state IN ('sent', 'uncertain')";
  const sent = `EXISTS (SELECT 1 FROM emails WHERE ${open})`;
  const [, , bounced] = await db.batch([
    needsOwner(db, caseId, "needs_you", { when: sent, id: emailId }),
    db.prepare(`${DROP_QUESTION} AND ${sent}`).bind(caseId, emailId),
    db
      .prepare(`UPDATE emails SET state = 'failed', reason = ?, provider_id = ? WHERE ${open}`)
      .bind(reason, providerId, emailId),
  ]);
  return bounced!.meta.changes === 1;
}

// Follow-ups over the daily limit have no `claimed_at`.
export async function listStaleSends(db: Db) {
  const query = `SELECT id, case_id, claimed_at FROM emails
    WHERE state = 'sending' AND coalesce(claimed_at, created_at) < ?`;
  const { results } = await db.prepare(query).bind(halfwayAgo()).all();
  return results as { id: string; case_id: string; claimed_at: string | null }[];
}

// Replies whose handling stopped, oldest first. One statement, so two runs never take the same one.
// One from before the first email was approved did not stop: it is never handled.
export async function claimUnfinished(db: Db) {
  const query = `UPDATE replies SET handling_since = ?
    WHERE handling_since < ?
      AND ((verdict IS NULL AND alerted_at IS NULL) OR (verdict = 'bot' AND outcome IS NULL))
      AND EXISTS (SELECT 1 FROM emails e WHERE e.case_id = replies.case_id
        AND e.answers IS NULL AND e.follow_up = 0 AND e.claimed_at <= handling_since)
    RETURNING *`;
  const { results } = await db.prepare(query).bind(new Date().toISOString(), halfwayAgo()).all();
  const claimed = results as (Reply & { case_id: string })[];
  return claimed.sort((a, b) => a.received_at.localeCompare(b.received_at));
}

// Alerts owed for a while. One statement, so two runs at once send one.
export async function claimOwedAlerts(db: Db) {
  const query = `UPDATE cases SET alert_tried = ?
    WHERE alert_due < ? AND state IN ('needs_you', 'stuck', 'person')
      AND coalesce(alert_tried, '') < ?
    RETURNING *`;
  const before = halfwayAgo();
  const { results } = await db.prepare(query).bind(new Date().toISOString(), before, before).all();
  return results as Case[];
}

export async function listWaiting(db: Db) {
  const { results } = await db.prepare("SELECT * FROM cases WHERE state = 'waiting'").all();
  return results as Case[];
}

// True for only one caller: the one that tells the owner.
export async function markStuck(db: Db, caseId: string) {
  const query =
    "UPDATE cases SET state = 'stuck', alert_due = ? WHERE id = ? AND state = 'waiting'";
  const { meta } = await db.prepare(query).bind(new Date().toISOString(), caseId).run();
  return meta.changes === 1;
}

// The company broke its silence.
export async function resume(db: Db, caseId: string) {
  const query = `UPDATE cases SET state = 'waiting', alert_due = NULL
    WHERE id = ? AND state = 'stuck'`;
  await db.prepare(query).bind(caseId).run();
}

// Never out of `person`. An open question goes with it.
export async function goOn(db: Db, caseId: string) {
  const query = `UPDATE cases SET state = 'waiting', alert_due = NULL, waiting_since = ?
    WHERE id = ? AND state IN ('needs_you', 'stuck')`;
  await db.batch([
    db.prepare(query).bind(new Date().toISOString(), caseId),
    db.prepare(DROP_QUESTION).bind(caseId),
  ]);
}

// Replaces the case's open question, about a `bot` email. False, and nothing changes: the open
// one is about a newer email.
export async function askQuestion(db: Db, caseId: string, emailId: string, question: string) {
  const id = crypto.randomUUID();
  const inserted = "EXISTS (SELECT 1 FROM questions WHERE id = ?)";
  const asked = `UPDATE replies SET outcome = 'Asked you.'
    WHERE case_id = ? AND email_id = ? AND ${inserted}`;
  const [, insert] = await db.batch([
    dropQuestion(db, caseId, emailId),
    insertQuestion(db, caseId, emailId, question, id),
    needsOwner(db, caseId, "needs_you", { when: inserted, id }),
    db.prepare(asked).bind(caseId, emailId, id),
  ]);
  return insert!.meta.changes === 1;
}

export async function listQuestions(db: Db, caseId: string) {
  const query = "SELECT * FROM questions WHERE case_id = ? ORDER BY created_at";
  const { results } = await db.prepare(query).bind(caseId).all();
  return results as Question[];
}

// True for only one caller: the one that may go on. The email becomes a `bot` one with no outcome.
export async function claimAnswer(db: Db, caseId: string, questionId: string, answer: string) {
  const open = "FROM questions WHERE id = ? AND case_id = ? AND answer IS NULL";
  const waiting = "EXISTS (SELECT 1 FROM cases WHERE id = ? AND state = 'waiting')";
  const [claimed] = await db.batch([
    db
      .prepare(
        `UPDATE cases SET facts = ltrim(facts || char(10) || ?, char(10)), state = 'waiting',
          alert_due = NULL, waiting_since = ?
          WHERE id = ? AND state = 'needs_you' AND EXISTS (SELECT 1 ${open})`,
      )
      .bind(answer, new Date().toISOString(), caseId, questionId, caseId),
    db
      .prepare(
        `UPDATE replies SET verdict = 'bot', outcome = NULL, handling_since = ?
          WHERE case_id = ? AND email_id = (SELECT email_id ${open}) AND ${waiting}`,
      )
      .bind(new Date().toISOString(), caseId, questionId, caseId, caseId),
    db
      .prepare(
        `UPDATE questions SET answer = ?
          WHERE id = ? AND case_id = ? AND answer IS NULL AND ${waiting}`,
      )
      .bind(answer, questionId, caseId, caseId),
  ]);
  return claimed!.meta.changes === 1;
}

// `replyId` is null for an alert about a send. An accepted one pays what was owed when it
// `started`, not what became owed since.
export async function recordAlert(
  db: Db,
  caseId: string,
  replyId: string | null,
  sent: boolean,
  started: string,
) {
  const owed = sent ? "CASE WHEN alert_due > ? THEN alert_due END" : "coalesce(alert_due, ?)";
  const flag = `UPDATE cases SET alert_failed = ?, alert_due = ${owed} WHERE id = ?`;
  const statements = [db.prepare(flag).bind(sent ? 0 : 1, started, caseId)];
  if (replyId && sent) {
    const query = "UPDATE replies SET alerted_at = ? WHERE case_id = ? AND email_id = ?";
    statements.push(db.prepare(query).bind(new Date().toISOString(), caseId, replyId));
  }
  await db.batch(statements);
}

export async function findCases(db: Db, addresses: string[]) {
  const query = `SELECT id FROM cases
    WHERE lower(address) IN (SELECT lower(value) FROM json_each(?))`;
  const { results } = await db.prepare(query).bind(JSON.stringify(addresses)).all();
  return (results as { id: string }[]).map((c) => c.id);
}

// One copy per case: a notice can be delivered again. None for a case closed meanwhile.
// Returns the cases where it is new.
export async function addReply(db: Db, caseIds: string[], r: NewReply) {
  const { results } = await db
    .prepare(
      `INSERT INTO replies
        (case_id, email_id, from_address, subject, body, attachments, received_at,
          authenticated, thread, handling_since)
        SELECT cases.id, ?, ?, ?, ?, ?, ?, ?, ?, ?
        FROM json_each(?) JOIN cases ON cases.id = json_each.value WHERE true
        ON CONFLICT DO NOTHING RETURNING case_id`,
    )
    .bind(
      r.email_id,
      r.from_address,
      r.subject,
      r.body,
      r.attachments,
      r.received_at,
      r.authenticated,
      r.thread,
      new Date().toISOString(),
      JSON.stringify(caseIds),
    )
    .all();
  return (results as { case_id: string }[]).map((row) => row.case_id);
}

// `person` is final: a verdict that arrives late never replaces it. An `outcome` here needs the
// owner. Without one, an `unsure` email asks them.
export async function recordVerdict(
  db: Db,
  caseId: string,
  emailId: string,
  verdict: Verdict,
  note: string,
  outcome?: string,
) {
  const state = afterVerdict(verdict) ?? (outcome ? "needs_you" : null);
  const query = `UPDATE replies SET verdict = ?, note = ?, outcome = ?
    WHERE case_id = ? AND email_id = ?`;
  const statements = [db.prepare(query).bind(verdict, note, outcome ?? null, caseId, emailId)];
  if (state) {
    statements.push(needsOwner(db, caseId, state), dropQuestion(db, caseId, emailId));
  }
  if (verdict === "unsure" && !outcome) {
    statements.push(insertQuestion(db, caseId, emailId, UNSURE_QUESTION));
  }
  await db.batch(statements);
}

// The owner's answer goes to the email held since. No outcome until it is handled, so it is
// found if handling stops.
export async function takeUp(db: Db, caseId: string, askedId: string, heldId: string) {
  const held = `UPDATE replies SET outcome = NULL, handling_since = ?
    WHERE case_id = ? AND email_id = ?`;
  const asked = `UPDATE replies SET outcome = 'Taken up with a later email.'
    WHERE case_id = ? AND email_id = ?`;
  await db.batch([
    db.prepare(held).bind(new Date().toISOString(), caseId, heldId),
    db.prepare(asked).bind(caseId, askedId),
  ]);
}

// What became of a `bot` email, and with `ownerNeeded` also the case.
export async function recordOutcome(
  db: Db,
  caseId: string,
  emailId: string,
  outcome: string,
  ownerNeeded = false,
) {
  const query = "UPDATE replies SET outcome = ? WHERE case_id = ? AND email_id = ?";
  const statements = [db.prepare(query).bind(outcome, caseId, emailId)];
  if (ownerNeeded) {
    statements.push(needsOwner(db, caseId), dropQuestion(db, caseId, emailId));
  }
  await db.batch(statements);
}

export async function listReplies(db: Db, caseId: string) {
  const query = "SELECT * FROM replies WHERE case_id = ? ORDER BY received_at";
  const { results } = await db.prepare(query).bind(caseId).all();
  return results as Reply[];
}

// Keeps the outcome and deletes the rest, in one batch. True if this call closed the case. False
// and still there: an email is being sent.
export async function closeCase(db: Db, caseId: string) {
  const keep = db
    .prepare(
      `INSERT INTO closed_cases (id, company, opened_at, ended_at, result, replies)
        SELECT id, company, created_at,
          coalesce((SELECT min(received_at) FROM replies
            WHERE case_id = cases.id AND verdict = 'person'), ?),
          state,
          (SELECT COUNT(*) FROM emails WHERE case_id = cases.id
            AND answers IS NOT NULL AND take_over = 0 AND state <> 'failed')
        FROM cases WHERE id = ?
          AND NOT EXISTS (SELECT 1 FROM emails WHERE case_id = cases.id AND state = 'sending')
        ON CONFLICT DO NOTHING`,
    )
    .bind(new Date().toISOString(), caseId);
  // Every later statement runs only once the outcome is kept.
  const closed = "EXISTS (SELECT 1 FROM closed_cases WHERE id = ?)";
  const sends = db
    .prepare(
      `INSERT INTO closed_sends (claimed_at, approved)
        SELECT claimed_at, approved FROM sends WHERE case_id = ? AND claimed_at > ? AND ${closed}`,
    )
    .bind(caseId, dayAgo(), caseId);
  // In this order: foreign keys.
  const deletes = ["questions", "replies", "emails", "cases"].map((table) => {
    const column = table === "cases" ? "id" : "case_id";
    const query = `DELETE FROM ${table} WHERE ${column} = ? AND ${closed}`;
    return db.prepare(query).bind(caseId, caseId);
  });
  const [kept] = await db.batch([keep, sends, ...deletes]);
  return kept!.meta.changes === 1;
}

// A send older than a day counts against no limit.
export async function forgetSends(db: Db) {
  await db.prepare("DELETE FROM closed_sends WHERE claimed_at <= ?").bind(dayAgo()).run();
}

export async function listClosed(db: Db) {
  const query = "SELECT * FROM closed_cases ORDER BY ended_at DESC";
  const { results } = await db.prepare(query).all();
  return results as ClosedCase[];
}
