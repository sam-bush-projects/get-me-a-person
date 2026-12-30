import type { SendResult } from "../cases/domain.js";

export interface Message {
  id: string;
  from: string;
  to: string;
  subject: string;
  text: string;
}

// Reasons are fixed text and a status code: never email text, addresses or keys.
export async function sendEmail(
  send: typeof fetch,
  apiKey: string,
  { id, to, ...message }: Message,
): Promise<SendResult> {
  let response: Response;
  try {
    response = await send("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
        "Idempotency-Key": id,
        "User-Agent": "get-me-a-person", // Resend answers 403 without one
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
