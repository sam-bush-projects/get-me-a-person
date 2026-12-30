import {
  ASSISTANT_LINE,
  canAnswer,
  canGoOn,
  canMarkPerson,
  closedResult,
  OWN_ADDRESS,
  ownAddressMessage,
  SILENT,
  type takeOverDraft,
  timeTaken,
  withAssistantLine,
} from "./cases/domain.js";
import type { Case, CaseSummary, ClosedCase, Email, Question, Reply } from "./cases/store.js";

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

function closedList(closed: ClosedCase[]) {
  if (!closed.length) return "";
  const items = closed.map((c) => {
    const replies = c.replies === 1 ? "1 automatic reply" : `${c.replies} automatic replies`;
    const time = timeTaken(c.opened_at, c.ended_at);
    return html`<li>${c.company}: ${closedResult(c.result)} Time taken: ${time}. ${replies}.</li>`;
  });
  return html`<h2>Closed cases</h2>
    <ul>
      ${items}
    </ul>`;
}

export function homePage(cases: CaseSummary[], closed: ClosedCase[]) {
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
      ${list} ${closedList(closed)}`,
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

function personButton(c: Case, reply: Reply) {
  if (!canMarkPerson(c.state, reply.verdict)) return "";
  return html`<form method="post" action="/cases/${c.id}/person">
    <input type="hidden" name="email" value="${reply.email_id}" />
    <button>A person wrote this</button>
  </form>`;
}

function answerView(answer: Email) {
  if (!answer.take_over) return sentView(answer);
  return html`<h3>Your message to ${answer.to_address}</h3>
    ${sentView(answer)}
    ${answer.state === "failed" ? html`<p>The app won't send it again. Write to them from your own mailbox.</p>` : ""}`;
}

function replyView(c: Case, reply: Reply, answers: Email[]) {
  return html`<h2>From ${reply.from_address}</h2>
    <p>${reply.received_at}</p>
    <p>Subject: ${reply.subject}</p>
    <p>${reply.verdict ? `Checked: ${reply.verdict}. ${reply.note}` : "Not checked."}</p>
    <p>${box(reply.body, html`readonly`)}</p>
    ${attachmentNote(reply.attachments)}
    <p>${reply.outcome ?? ""}</p>
    ${reply.outcome === OWN_ADDRESS ? box(ownAddressMessage(c), html`readonly`) : ""}
    ${answers.map(answerView)} ${personButton(c, reply)}`;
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

function takeOverForm(c: Case, draft: ReturnType<typeof takeOverDraft>) {
  if (!draft) return "";
  return html`<form method="post" action="/cases/${c.id}/take-over">
    <p>A person replied. This message shows the company your own email address.</p>
    <p>To: ${draft.to_address}</p>
    <p>Subject: ${draft.subject}</p>
    <p>${ASSISTANT_LINE}</p>
    <input type="hidden" name="to" value="${draft.to_address}" />
    <p>${box(draft.body, html`name="body"`)}</p>
    <button>Approve and send</button>
  </form>`;
}

// Not while the first email is being sent: the close would be refused.
function closeForm(c: Case, email: Email) {
  if (email.state === "sending") return "";
  return html`<h2>Close this case</h2>
    <form method="post" action="/cases/${c.id}/close">
      <p>
        <label
          ><input type="checkbox" name="confirm" value="yes" required /> Delete this case's emails,
          facts and addresses</label
        >
      </p>
      <p>
        This can't be undone, and you won't hear about a later reply. The app keeps the company, the
        time taken, the result and the number of replies.
      </p>
      <p>
        The email, AI and database services keep their own copies for a time. Alerts stay in your
        mailbox.
      </p>
      <button>Close and delete</button>
    </form>`;
}

export function casePage(
  c: Case,
  email: Email,
  followUps: Email[],
  replies: Reply[],
  answers: Email[],
  question: Question | undefined,
  takeOver: ReturnType<typeof takeOverDraft>,
) {
  return page(
    c.company,
    html`<p><a href="/">All cases</a></p>
      <p>State: ${c.state}</p>
      ${c.alert_failed ? html`<p>An alert to you may not have arrived. Check this page for news.</p>` : ""}
      ${c.state === "stuck" ? html`<p>${SILENT}</p>` : ""} ${questionForm(c, question)}
      ${takeOverForm(c, takeOver)} ${goOnButton(c, email)}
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
          answers.filter((a) => a.answers === r.email_id),
        ),
      )}
      ${closeForm(c, email)}`,
  );
}
