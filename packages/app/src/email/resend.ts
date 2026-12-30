import { NO_TEXT, type SendResult } from "../cases/domain.js";
import { htmlToText } from "./text.js";

const API = "https://api.resend.com/emails";

// Resend answers 403 without a User-Agent.
const auth = (apiKey: string) => ({
  Authorization: `Bearer ${apiKey}`,
  "User-Agent": "get-me-a-person",
});

export interface Message {
  id: string;
  from: string;
  to: string;
  subject: string;
  text: string;
  headers?: Record<string, string> | undefined;
}

// Reasons are fixed text and a status code: never email text, addresses or keys.
export async function sendEmail(
  send: typeof fetch,
  apiKey: string,
  { id, to, ...message }: Message,
): Promise<SendResult> {
  let response: Response;
  try {
    response = await send(API, {
      method: "POST",
      headers: {
        ...auth(apiKey),
        "Content-Type": "application/json",
        "Idempotency-Key": id,
      },
      body: JSON.stringify({ ...message, to: [to] }),
      signal: AbortSignal.timeout(10_000),
    });
  } catch {
    return { state: "uncertain", reason: "No answer from the email service." };
  }
  const { status } = response;
  if (!response.ok) {
    // 408 and 409 do not say whether the email was taken.
    const refused = status >= 400 && status < 500 && status !== 408 && status !== 409;
    return {
      state: refused ? "failed" : "uncertain",
      reason: `The email service answered with status ${status}.`,
    };
  }
  const answer = (await response.json().catch(() => null)) as { id?: unknown } | null;
  return typeof answer?.id === "string"
    ? { state: "sent", providerId: answer.id }
    : { state: "uncertain", reason: "The email service's answer could not be read." };
}

// `<...>` in printable ASCII, so no white space, and short. Their ids are only copied if they
// look like one.
const MESSAGE_ID = /<[!-;=?-~]{1,250}>/g;

// Their last 20 references, then their own id. Empty without a usable id of their own.
function thread(references: unknown, messageId: unknown) {
  const ids = (text: unknown) => (typeof text === "string" ? (text.match(MESSAGE_ID) ?? []) : []);
  const [own] = ids(messageId);
  return own ? [...ids(references).slice(-20), own].join(" ") : "";
}

// The notice has no body. Null on any failure or unusable answer, so the notice comes again.
export async function fetchReceived(send: typeof fetch, apiKey: string, id: string) {
  try {
    const url = `${API}/receiving/${encodeURIComponent(id)}?html_format=cid`;
    const signal = AbortSignal.timeout(10_000);
    const response = await send(url, { headers: auth(apiKey), signal });
    if (!response.ok) return null;
    const answer = (await response.json()) as Record<string, unknown> | null;
    const { from, subject, text, html, attachments, created_at } = answer ?? {};
    if (typeof from !== "string") return null;
    const checks = answer?.authentication as { dkim?: unknown; dmarc?: unknown } | null;
    const headers = answer?.headers as { references?: unknown } | null;
    const time = new Date(typeof created_at === "string" ? created_at : NaN).getTime();
    return {
      from_address: from,
      subject: typeof subject === "string" ? subject : "",
      body:
        typeof text === "string" && text.trim()
          ? text
          : htmlToText(typeof html === "string" ? html : "") || NO_TEXT,
      attachments: Array.isArray(attachments) ? attachments.length : 0,
      received_at: new Date(Number.isNaN(time) ? Date.now() : time).toISOString(),
      // `dkim` passes only if the signing domain matches From. SPF alone proves nothing about it.
      // https://resend.com/docs/api-reference/emails/retrieve-received-email
      authenticated: checks?.dkim === "pass" || checks?.dmarc === "pass" ? 1 : 0,
      thread: thread(headers?.references, answer?.message_id),
    };
  } catch {
    return null;
  }
}
