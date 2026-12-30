// Sends a claimed email, records the result and tells the owner if it was not accepted.
import type { Env } from "../app.js";
import { alertOwner } from "../email/alerts.js";
import { sendEmail } from "../email/resend.js";
import { withAssistantLine, type SendResult } from "./domain.js";
import * as store from "./store.js";

export async function deliver(
  env: Env,
  send: typeof fetch,
  origin: string,
  c: store.Case,
  email: Pick<store.Email, "id" | "to_address" | "subject" | "body">,
  headers?: Record<string, string>,
) {
  const result = await sendEmail(send, env.RESEND_API_KEY, {
    id: email.id,
    from: c.address,
    to: email.to_address,
    subject: email.subject,
    text: withAssistantLine(email.body),
    headers,
  });
  await settle(env, send, origin, c, email.id, result);
}

// Records what became of an email and tells the owner if it was not accepted.
export async function settle(
  env: Env,
  send: typeof fetch,
  origin: string,
  c: store.Case,
  emailId: string,
  result: SendResult,
) {
  // False: already recorded, so the owner was told.
  if (!(await store.recordSend(env.DB, c.id, emailId, result))) return;
  if (result.state !== "sent") {
    await alertOwner(send, env, {
      c,
      emailId,
      what:
        result.state === "failed" ? "Your email was not sent." : "Your email may have been sent.",
      note: result.reason,
      link: `${origin}/cases/${c.id}`,
    });
  }
}

// A notice that an email did not arrive. Returns the status to answer with.
export async function handleBounce(
  env: Env,
  send: typeof fetch,
  origin: string,
  caseIds: string[],
  providerId: string,
  to: string[],
  reason: string,
) {
  // Looked for first, so a send recorded in between is not missed.
  const sending = await store.hasSending(env.DB, caseIds);
  const sent = await store.findSent(env.DB, providerId);
  // Our own send may not be recorded yet: then the notice must come again.
  if (!sent && sending) return 503;
  const email = sent ?? (await store.findUnclear(env.DB, caseIds, providerId, to));
  if (!email) return 200;
  if (await store.recordBounce(env.DB, email.case_id, email.id, providerId, reason)) {
    await alertOwner(send, env, {
      c: (await store.getCase(env.DB, email.case_id))!,
      // The alert about an unclear send used the plain key, with another text.
      emailId: sent ? email.id : `${email.id}-bounced`,
      what: "Your email was not delivered.",
      note: reason,
      link: `${origin}/cases/${email.case_id}`,
    });
  }
  return 200;
}
