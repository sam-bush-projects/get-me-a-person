// Sends a claimed email, records the result and tells the owner if it was not accepted.
import type { Env } from "../app.js";
import { alertOwner } from "../email/alerts.js";
import { sendEmail } from "../email/resend.js";
import { withAssistantLine } from "./domain.js";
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
  await store.recordSend(env.DB, c.id, email.id, result);
  if (result.state !== "sent") {
    await alertOwner(send, env, {
      c,
      emailId: email.id,
      what:
        result.state === "failed" ? "Your email was not sent." : "Your email may have been sent.",
      note: result.reason,
      link: `${origin}/cases/${c.id}`,
    });
  }
}
