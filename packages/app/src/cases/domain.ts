// The rules of a case. No I/O.
export type EmailState = "draft" | "sending" | "sent" | "failed" | "uncertain";
export type CaseState = "draft" | "waiting" | "needs_you" | "person";
export type Verdict = "person" | "bot" | "unsure" | "failed";

// Caps what a script or a stolen sign-in could send.
export const MAX_APPROVALS_PER_HOUR = 10;

export type SendResult =
  { state: "sent"; providerId: string } | { state: "failed" | "uncertain"; reason: string };

export function afterSend(result: SendResult): { email: EmailState; case: CaseState } {
  return { email: result.state, case: result.state === "sent" ? "waiting" : "needs_you" };
}

// Null leaves the case as it is.
export function afterVerdict(verdict: Verdict): CaseState | null {
  if (verdict === "bot") return null;
  return verdict === "person" ? "person" : "needs_you";
}

// "Go on waiting": only if there is something to wait for.
export function canGoOn(state: CaseState, firstEmail: EmailState) {
  return state === "needs_you" && (firstEmail === "sent" || firstEmail === "uncertain");
}

// The random part is how incoming mail finds its case, so it must not be guessable.
export function caseAddress(domain: string) {
  const random = crypto.getRandomValues(new Uint8Array(16));
  const hex = Array.from(random, (byte) => byte.toString(16).padStart(2, "0")).join("");
  return `case-${hex}@${domain}`;
}

export function firstEmail(problem: string, facts: string) {
  const parts = [
    "Hello,",
    problem,
    facts && `Details:\n${facts}`,
    "Please have a person read this and reply.",
    "Thank you.",
  ];
  return { subject: "A customer needs help", body: parts.filter(Boolean).join("\n\n") };
}

// Never names the owner. Added when sending, so an edit can't remove it.
export const ASSISTANT_LINE = "I am an automated assistant writing for a customer.";

export function withAssistantLine(body: string) {
  return `${ASSISTANT_LINE}\n\n${body}`;
}

export const NO_TEXT = "[This email has no text.]";

export const MAX_REPLY_LENGTH = 100_000;

export function replyBody(text: string) {
  if (text.length <= MAX_REPLY_LENGTH) return text;
  // Never end on the first half of a surrogate pair.
  const last = text.charCodeAt(MAX_REPLY_LENGTH - 1);
  const end = last >= 0xd800 && last <= 0xdbff ? MAX_REPLY_LENGTH - 1 : MAX_REPLY_LENGTH;
  return `${text.slice(0, end)}\n[The rest of this email was cut.]`;
}
