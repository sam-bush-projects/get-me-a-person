import type { Env } from "../app.js";
import type { Case, NewReply } from "../cases/store.js";
import { sendEmail } from "./resend.js";

/** Emails the owner, never from the case's address. True if the email service took it. */
export async function alertOwner(
  send: typeof fetch,
  env: Env,
  alert: { c: Case; reply: NewReply; what: string; note: string; link: string },
) {
  const { c, reply, what, note, link } = alert;
  const email = `From: ${reply.from_address}\nSubject: ${reply.subject}\n\n${reply.body}`;
  const result = await sendEmail(send, env.RESEND_API_KEY, {
    id: `alert-${c.id}-${reply.email_id}`,
    from: `alerts@${env.MAIL_DOMAIN}`,
    to: env.OWNER_EMAIL,
    subject: `${c.company}: ${what}`,
    text: [what, note, link, "The company's email:", email].filter(Boolean).join("\n\n"),
  });
  return result.state === "sent";
}
