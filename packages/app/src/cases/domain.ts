// The rules of a case. No I/O.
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

// Never names the owner. Kept out of the stored text, so an edit can't remove it.
const ASSISTANT_LINE = "I am an automated assistant writing for a customer.";

export function withAssistantLine(body: string) {
  return `${ASSISTANT_LINE}\n\n${body}`;
}
