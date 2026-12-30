// The hourly run: follows up on silent cases, then tells the owner. Never logs.
import type { Env } from "../app.js";
import { alertOwner } from "../email/alerts.js";
import { deliver, settle } from "./deliver.js";
import {
  followUpBody,
  followUpStep,
  isFromCompany,
  lastWriter,
  LIMIT_REASON,
  replySubject,
  SILENT,
  threadHeaders,
} from "./domain.js";
import * as store from "./store.js";

// One item's error does not stop the others. The first is thrown, so the run shows as failed.
export async function runEach<T>(items: T[], work: (item: T) => Promise<unknown>) {
  let failure: { error: unknown } | undefined;
  for (const item of items) {
    try {
      await work(item);
    } catch (error) {
      failure ??= { error };
    }
  }
  if (failure) throw failure.error;
}

export async function followUpAll(env: Env, send: typeof fetch) {
  await runEach(await store.listWaiting(env.DB), (c) => followUp(env, send, c));
}

async function followUp(env: Env, send: typeof fetch, c: store.Case) {
  const first = await store.getEmail(env.DB, c.id);
  if (!first) return;
  const replies = await store.listReplies(env.DB, c.id);
  const answers = await store.listAnswers(env.DB, c.id);
  const followUps = await store.listFollowUps(env.DB, c.id);
  const theirs = replies.filter((r) => isFromCompany(r, c.support_address));
  const times = (list: (string | null)[]) => list.filter((time) => time !== null);
  const { step, since } = followUpStep(
    new Date().toISOString(),
    times([...[first, ...answers].map((e) => e.claimed_at), c.waiting_since]),
    theirs.map((r) => r.received_at),
    times(followUps.map((e) => e.claimed_at)),
  );
  if (step === "wait") return;
  if (step === "stuck") {
    if (!(await store.markStuck(env.DB, c.id))) return;
    return alertOwner(send, env, {
      c,
      what: "No person has answered.",
      note: SILENT,
      link: `${c.site}/cases/${c.id}`,
      emailId: `stuck-${c.id}-${since}`,
    });
  }
  const last = theirs.at(-1);
  const email = {
    id: `follow-up-${c.id}-${since}`,
    to_address: lastWriter(replies, c.support_address),
    subject: replySubject(last?.subject ?? first.subject),
    body: followUpBody(first.body),
  };
  const claim = await store.claimFollowUp(env.DB, c.id, email);
  if (!claim) return;
  if (claim.claimed_at) {
    await deliver(env, send, c.site, c, email, threadHeaders(last?.thread ?? ""));
  } else {
    await settle(env, send, c.site, c, email.id, { state: "failed", reason: LIMIT_REASON });
  }
}
