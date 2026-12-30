import {
  ASSISTANT_LINE,
  canAnswer,
  canGoOn,
  OWN_ADDRESS,
  ownAddressMessage,
  SILENT,
  withAssistantLine,
} from "./cases/domain.js";
import type { Case, CaseSummary, Email, Question, Reply } from "./cases/store.js";

const ESCAPES: Record<string, string> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#39;",
};

export class Html {
  constructor(readonly text: string) {}
}

function render(value: unknown): string {
  if (value instanceof Html) return value.text;
  if (Array.isArray(value)) return value.map(render).join("");
  return String(value).replace(/[&<>"']/g, (char) => ESCAPES[char]!);
}

/** HTML template. Every value is escaped unless it is itself `html`. Quote attribute values. */
export function html(strings: TemplateStringsArray, ...values: unknown[]) {
  return new Html(strings.reduce((out, part, i) => out + render(values[i - 1]) + part));
}

// No styles or scripts, so the policy needs no exception for them.
const HEADERS = {
  "Content-Type": "text/html; charset=utf-8",
  "Content-Security-Policy":
    "default-src 'none'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'",
  "Referrer-Policy": "same-origin", // "no-referrer" would make forms send `Origin: null`
  "Cache-Control": "no-store",
  "X-Content-Type-Options": "nosniff",
};

export function page(title: string, body: Html, status = 200) {
  const document = html`<!doctype html>
    <html lang="en">
      <meta charset="utf-8" />
      <meta name="viewport" content="width=device-width, initial-scale=1" />
      <title>${title}</title>
      <h1>${title}</h1>
      ${body}
    </html>`;
  return new Response(document.text, { status, headers: HEADERS });
}

export function homePage(cases: CaseSummary[]) {
  const items = cases.map(
    (c) => html`<li><a href="/cases/${c.id}">${c.company}</a> (${c.state})</li>`,
  );
  const list = cases.length
    ? html`<ul>
        ${items}
      </ul>`
    : html`<p>No cases yet.</p>`;
  return page(
    "Your cases",
    html`<p><a href="/cases/new">New case</a></p>
      ${list}`,
  );
}

export function newCasePage() {
  return page(
    "New case",
    html`<p>Never enter a password.</p>
      <form method="post" action="/cases">
        <p>
          <label>Company <input name="company" required /></label>
        </p>
        <p>
          <label
            >Support email address <input name="support_address" type="email" required
          /></label>
        </p>
        <p>
          <label>Problem <textarea name="problem" required></textarea></label>
        </p>
        <p>
          <label>Facts the app may use (optional) <textarea name="facts"></textarea></label>
        </p>
        <button>Save and review the email</button>
      </form>`,
  );
}

const STATUS = {
  sending: "Being sent. Reload the page to see the result.",
  sent: "Sent.",
  failed: "Not sent.",
  uncertain: "This email may have been sent.",
};

// The parser drops one line break after <textarea>, so no other space may be added.
// prettier-ignore
const box = (text: string, attributes: Html) => html`<textarea ${attributes} rows="15" cols="40">
${text}</textarea>`;

// An email that was approved or claimed: its state and the text as sent.
function sentView(email: Email) {
  const bounced = email.state === "failed" && email.provider_id;
  const status = bounced ? "Not delivered." : STATUS[email.state as keyof typeof STATUS];
  return html`<p>${status} ${email.reason ?? ""}</p>
    <p>${box(withAssistantLine(email.body), html`readonly`)}</p>`;
}

function emailView(caseId: string, email: Email) {
  if (email.state !== "draft") return sentView(email);
  return html`<p>Nothing is sent until you approve. The email starts with:</p>
    <p>${ASSISTANT_LINE}</p>
    <form method="post" action="/cases/${caseId}/approve">
      <p>${box(email.body, html`name="body"`)}</p>
      <button>Approve and send</button>
    </form>`;
}

function attachmentNote(count: number) {
  if (!count) return "";
  return count === 1
    ? html`<p>This email had 1 attachment. It is not stored.</p>`
    : html`<p>This email had ${count} attachments. They are not stored.</p>`;
}

function replyView(c: Case, reply: Reply, answer?: Email) {
  return html`<h2>From ${reply.from_address}</h2>
    <p>${reply.received_at}</p>
    <p>Subject: ${reply.subject}</p>
    <p>${reply.verdict ? `Checked: ${reply.verdict}. ${reply.note}` : "Not checked."}</p>
    <p>${box(reply.body, html`readonly`)}</p>
    ${attachmentNote(reply.attachments)}
    <p>${reply.outcome ?? ""}</p>
    ${reply.outcome === OWN_ADDRESS ? box(ownAddressMessage(c), html`readonly`) : ""}
    ${answer ? sentView(answer) : ""}`;
}

function goOnButton(c: Case, email: Email) {
  if (!canGoOn(c.state, email)) return "";
  return html`<form method="post" action="/cases/${c.id}/wait">
    <button>Go on waiting</button>
  </form>`;
}

function questionForm(c: Case, question?: Question) {
  if (!question || !canAnswer(c.state)) return "";
  return html`<form method="post" action="/cases/${c.id}/answer">
    <p>${question.question}</p>
    <p>Never enter a password.</p>
    <input type="hidden" name="question" value="${question.id}" />
    <p>
      <label>Your answer <input name="answer" required /></label>
    </p>
    <button>Answer</button>
  </form>`;
}

export function casePage(
  c: Case,
  email: Email,
  followUps: Email[],
  replies: Reply[],
  answers: Email[],
  question?: Question,
) {
  return page(
    c.company,
    html`<p><a href="/">All cases</a></p>
      <p>State: ${c.state}</p>
      ${c.alert_failed ? html`<p>An alert to you may not have arrived. Check this page for news.</p>` : ""}
      ${c.state === "stuck" ? html`<p>${SILENT}</p>` : ""} ${questionForm(c, question)}
      ${goOnButton(c, email)}
      <p>To: ${email.to_address}</p>
      <p>Subject: ${email.subject}</p>
      ${emailView(c.id, email)}
      ${followUps.map(
        (e) =>
          html`<h2>Follow-up to ${e.to_address}</h2>
            <p>${e.created_at}</p>
            ${sentView(e)}`,
      )}
      ${replies.map((r) =>
        replyView(
          c,
          r,
          answers.find((a) => a.answers === r.email_id),
        ),
      )}`,
  );
}
