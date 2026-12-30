import type { Env } from "../app.js";
import { handleBounce } from "../cases/deliver.js";
import { BOUNCES, replyBody } from "../cases/domain.js";
import { handleReply } from "../cases/handle-email.js";
import * as store from "../cases/store.js";
import { fetchReceived } from "../email/resend.js";
import { verifyNotice } from "../email/webhook.js";

// What the rate limit counts: an IPv4 address, or an IPv6 /64.
function network(ip: string) {
  if (!ip.includes(":")) return ip;
  const [head = [], tail] = ip.split("::").map((part) => (part ? part.split(":") : []));
  const zeros = tail ? Array<string>(Math.max(0, 8 - head.length - tail.length)).fill("0") : [];
  const groups = [...head, ...zeros, ...(tail ?? [])].slice(0, 4);
  return groups.map((group) => parseInt(group, 16).toString(16)).join(":");
}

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
  const type = typeof notice?.type === "string" ? notice.type : "";
  const reason = Object.hasOwn(BOUNCES, type) ? BOUNCES[type] : undefined;
  if ((type !== "email.received" && !reason) || typeof id !== "string" || !id) return null;
  // Our own email comes from the case's address. An incoming one goes to it.
  const fields = reason ? [data?.from] : [data?.to, data?.cc, data?.bcc, data?.received_for];
  const addresses = fields
    .flat()
    .flatMap((a) => (typeof a === "string" ? (a.match(/case-[0-9a-f]{32}@[\w.-]+/gi) ?? []) : []));
  const to = [data?.to].flat().filter((a) => typeof a === "string");
  return addresses.length ? { id, addresses, to, reason } : null;
}

/** The mail notice: no sign-in, so the signature is the check. Answers hold a status only. */
export async function inbound(request: Request, env: Env, send: typeof fetch) {
  const answer = (status: number) => new Response(null, { status });
  const key = network(request.headers.get("CF-Connecting-IP") ?? "");
  if (!(await env.NOTICE_LIMIT.limit({ key })).success) return answer(429);
  const secret = env.RESEND_WEBHOOK_SECRET;
  const settings = [secret, env.RESEND_API_KEY, env.ANTHROPIC_API_KEY, env.MAIL_DOMAIN];
  if (!settings.every(Boolean)) return answer(500);
  const rawBody = await request.text();
  if (!(await verifyNotice(request.headers, rawBody, secret, Date.now()))) return answer(400);
  const notice = readNotice(rawBody);
  if (!notice) return answer(200);
  const caseIds = await store.findCases(env.DB, notice.addresses);
  if (!caseIds.length) return answer(200);
  const { origin } = new URL(request.url);
  if (notice.reason) {
    const { id, to, reason } = notice;
    return answer(await handleBounce(env, send, origin, caseIds, id, to, reason));
  }
  const email = await fetchReceived(send, env.RESEND_API_KEY, notice.id);
  if (!email) return answer(502);
  const reply = { ...email, body: replyBody(email.body), email_id: notice.id };
  const added = await store.addReply(env.DB, caseIds, reply);
  await Promise.all(added.map((caseId) => handleReply(env, send, origin, caseId, reply)));
  return answer(200);
}
