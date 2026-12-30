import type { Env } from "../app.js";
import * as store from "../cases/store.js";
import { sendEmail } from "./resend.js";

/** Emails the owner, never from the case's address, and records whether it was accepted. */
export async function alertOwner(
  send: typeof fetch,
  env: Env,
  alert: {
    c: store.Case;
    what: string;
    note: string;
    link: string;
    // What the alert is about: a company's email, or else a key for our own event.
    reply?: store.NewReply;
    emailId?: string;
    // Set for a second alert about an email: Resend refuses a used key with another text.
    again?: string | undefined;
  },
) {
  const { c, reply, what, note, link } = alert;
  // A closed case's text must not be mailed again, with a dead link.
  if (!(await store.getCase(env.DB, c.id))) return;
  const theirs =
    reply &&
    `The company's email:\n\nFrom: ${reply.from_address}\nSubject: ${reply.subject}\n\n${reply.body}`;
  const again = alert.again ? `-${alert.again}` : "";
  const started = new Date().toISOString();
  const result = await sendEmail(send, env.RESEND_API_KEY, {
    id: reply ? `alert-${c.id}-${reply.email_id}${again}` : `alert-${alert.emailId}`,
    from: `alerts@${env.MAIL_DOMAIN}`,
    to: env.OWNER_EMAIL,
    subject: `${c.company}: ${what}`,
    text: [what, note, link, theirs].filter(Boolean).join("\n\n"),
  });
  await store.recordAlert(env.DB, c.id, reply?.email_id ?? null, result.state === "sent", started);
}
