// The rules of a case. No I/O.
export type EmailState = "draft" | "sending" | "sent" | "failed" | "uncertain";
export type CaseState = "draft" | "waiting" | "needs_you" | "person" | "stuck";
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
export function canGoOn(
  state: CaseState,
  firstEmail: { state: EmailState; provider_id: string | null },
) {
  const stopped = state === "needs_you" || state === "stuck";
  // `failed` with a provider id: the service took it, then it bounced.
  const { state: email, provider_id } = firstEmail;
  return (
    stopped && (email === "sent" || email === "uncertain" || (email === "failed" && !!provider_id))
  );
}

// What a closed case's last state says.
export function closedResult(state: CaseState) {
  if (state === "person") return "A person replied.";
  return state === "draft" ? "Nothing was sent." : "No person replied.";
}

// Between two ISO times, rounded down.
export function timeTaken(from: string, to: string) {
  const hours = Math.floor((Date.parse(to) - Date.parse(from)) / (60 * 60 * 1000));
  if (hours < 1) return "under an hour";
  if (hours < 48) return hours === 1 ? "1 hour" : `${hours} hours`;
  return `${Math.floor(hours / 24)} days`;
}

// Only then does the page show the open question. `claimAnswer()` checks it again.
export const canAnswer = (state: CaseState) => state === "needs_you";

// The owner may say that a judged email is a person's. An unjudged one could still get a verdict.
export const canMarkPerson = (state: CaseState, verdict: Verdict | null) =>
  state !== "person" && verdict !== null && verdict !== "person";

// Exactly one plain address: no name, list or line break. The length cap bounds the backtracking.
const ADDRESS = /^[^\s@<>(),;:"[\]\\]+@[^\s@<>(),;:"[\]\\]+\.[^\s@<>(),;:"[\]\\]+$/;

export const isPlainAddress = (text: string) => text.length <= 254 && ADDRESS.test(text);

// The address of a From line: the `<...>` it ends with, or the whole text. Null if not one.
export function senderAddress(from: string) {
  const text = from.trim();
  // Two addresses: no telling which one was checked. A backslash can hide a quote.
  if (text.includes("\\") || text.replace(/"[^"]*"/g, "").split("@").length > 2) return null;
  const open = text.lastIndexOf("<");
  const address = open >= 0 && text.endsWith(">") ? text.slice(open + 1, -1) : text;
  return isPlainAddress(address) ? address : null;
}

// Anyone can have an address at these, so the domain says nothing.
const SHARED =
  /^(gmail|googlemail|outlook|hotmail|live|msn|yahoo|ymail|icloud|me|mac|aol|gmx|proton|protonmail)\.(com|net|[a-z]{2}|com?\.[a-z]{2})$/;

// The sender check: may the app answer this email by itself, and trust its details?
export function isFromCompany(
  reply: { from_address: string; authenticated: number },
  supportAddress: string,
) {
  const sender = senderAddress(reply.from_address)?.toLowerCase();
  if (!reply.authenticated || !sender) return false;
  const support = supportAddress.toLowerCase();
  const domain = (address: string) => address.slice(address.lastIndexOf("@") + 1);
  const [theirs, ours] = [domain(sender), domain(support)];
  if (SHARED.test(ours)) return sender === support;
  return theirs === ours || theirs.endsWith(`.${ours}`) || ours.endsWith(`.${theirs}`);
}

// Also the addresses that bounces come from.
const NO_REPLY = /(^|[+_.-])((no|do[-_.]?not)[-_.]?reply|mailer-daemon|postmaster)([+_.-][^@]*)?@/i;

// Who gets our next email: the newest writer from the company that takes answers.
export function lastWriter(
  replies: { from_address: string; authenticated: number }[],
  supportAddress: string,
) {
  const writers = replies
    .filter((r) => isFromCompany(r, supportAddress))
    .map((r) => senderAddress(r.from_address)!)
    .filter((address) => !NO_REPLY.test(address));
  return writers.at(-1) ?? supportAddress;
}

export const replySubject = (subject: string) =>
  /^re: /i.test(subject) ? subject : `Re: ${subject}`;

export const takeOverMessage = (ownerEmail: string) =>
  `Thank you for your reply. The customer will continue from here.\n\nPlease write to them directly at ${ownerEmail} from now on.`;

// Does the text hold this whole address, not one that only contains it?
export const namesAddress = (text: string, address: string) =>
  text
    .toLowerCase()
    .split(/[\s<>(),;:"[\]]+/)
    .some((word) => word.replace(/[.!?]+$/, "") === address.toLowerCase());

// What the owner may approve once a person replied, or null. It shows the owner's own address, so
// it goes to that person only if they pass the sender check, else to the support address.
export function takeOverDraft(
  c: { state: CaseState; support_address: string },
  replies: {
    email_id: string;
    from_address: string;
    authenticated: number;
    subject: string;
    thread: string;
    verdict: Verdict | null;
  }[],
  answers: { take_over: number }[],
  ownerEmail: string,
) {
  const person = replies.filter((r) => r.verdict === "person").at(-1);
  if (c.state !== "person" || !person || answers.some((a) => a.take_over)) return null;
  return {
    answers: person.email_id,
    to_address: lastWriter([person], c.support_address),
    subject: replySubject(person.subject),
    body: takeOverMessage(ownerEmail),
    thread: person.thread,
  };
}

// `thread` is message ids, the last one the email being answered.
export function threadHeaders(thread: string) {
  const last = thread.split(" ").at(-1)!;
  return last ? { References: thread, "In-Reply-To": last } : undefined;
}

export const SILENT =
  "This case is stuck: no person answered 2 follow-ups. Reach them another way, or go on waiting.";

const DAY = 24 * 60 * 60 * 1000;

// What silence calls for. Times are ISO strings. `starts` begin the clock and the count over.
// `theirs` only the clock: a receipt for each follow-up must not bring another without end.
export function followUpStep(now: string, starts: string[], theirs: string[], followUps: string[]) {
  const newest = (times: string[]) => [...times].sort().at(-1)!;
  const sent = followUps.filter((time) => time > newest(starts));
  const since = newest([...starts, ...theirs, ...sent]);
  const due = Date.parse(now) - Date.parse(since) >= (sent.length ? 3 : 1) * DAY;
  const step = !due ? "wait" : sent.length < 2 ? "follow_up" : "stuck";
  return { step, since } as const;
}

export const followUpBody = (firstBody: string) =>
  `I am following up on this email. No person has answered it yet.\n\n${firstBody}`;

// Longer than any handling takes: after this, what is unfinished was stopped.
export const HALFWAY = 10 * 60 * 1000;

// Why an email of ours did not arrive, by the type of the notice. Never the notice's own text.
export const BOUNCES: Record<string, string> = {
  "email.bounced": "It bounced: the company's mail server refused it.",
  "email.failed": "The email service could not send it.",
  "email.suppressed": "The email service blocks this address after an earlier bounce or complaint.",
};

export const LIMIT_REASON = "The daily limit of emails was reached.";

// Caps what two bots answering each other could send.
export const MAX_SENDS_PER_DAY = 50;

// Caps what one case can send before a person answers.
export const MAX_REPLIES_PER_CASE = 6;
export const STUCK = `This case is stuck: the app sent ${MAX_REPLIES_PER_CASE} replies and no person answered.`;

export const UNSURE_QUESTION =
  "If a person wrote this, answer them yourself. The case page has a button and a message for that. If a bot wrote it, give any detail the app may use in its answer.";

export const OWN_ADDRESS =
  "They will only deal with your own email address. Send them the message below from it.";

// For the owner to send. To the support address: the sender of an email may be forged.
export function ownAddressMessage(c: { support_address: string; problem: string; facts: string }) {
  const parts = [
    `To: ${c.support_address}`,
    "Hello,",
    "I am writing from my own email address about this:",
    c.problem,
    c.facts && `Details:\n${c.facts}`,
    "Please have a person read this and reply.",
    "Thank you.",
  ];
  return parts.filter(Boolean).join("\n\n");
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
