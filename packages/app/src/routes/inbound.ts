import type { Env } from "../app.js";
import { replyBody } from "../cases/domain.js";
import * as store from "../cases/store.js";
import { fetchReceived } from "../email/resend.js";
import { verifyNotice } from "../email/webhook.js";

// The email's id and the case addresses it names, or null for a notice with nothing to do.
function readNotice(rawBody: string) {
  let notice;
  try {
    notice = JSON.parse(rawBody) as { type?: unknown; data?: Record<string, unknown> } | null;
  } catch {
    return null;
  }
  const data = notice?.data;
  const id = data?.email_id;
  if (notice?.type !== "email.received" || typeof id !== "string" || !id) return null;
  const addresses = [data?.to, data?.cc, data?.bcc, data?.received_for]
    .flat()
    .flatMap((a) => (typeof a === "string" ? (a.match(/case-[^\s<>]+@[^\s<>]+/gi) ?? []) : []));
  return addresses.length ? { id, addresses } : null;
}

/** The mail notice: no sign-in, so the signature is the check. Answers hold a status only. */
export async function inbound(request: Request, env: Env, send: typeof fetch) {
  const answer = (status: number) => new Response(null, { status });
  const secret = env.RESEND_WEBHOOK_SECRET;
  if (!secret || !env.RESEND_API_KEY) return answer(500);
  const rawBody = await request.text();
  if (!(await verifyNotice(request.headers, rawBody, secret, Date.now()))) return answer(400);
  const notice = readNotice(rawBody);
  if (!notice) return answer(200);
  const caseIds = await store.findCases(env.DB, notice.addresses);
  if (!caseIds.length) return answer(200);
  const email = await fetchReceived(send, env.RESEND_API_KEY, notice.id);
  if (!email) return answer(502);
  await store.addReply(env.DB, caseIds, {
    ...email,
    email_id: notice.id,
    body: replyBody(email.body),
  });
  return answer(200);
}
