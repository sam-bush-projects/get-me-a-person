import { withAssistantLine } from "./cases/domain.js";
import type { Case, CaseSummary, Email } from "./cases/store.js";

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

// The parser drops one line break after <textarea>, so no other space may be added.
// prettier-ignore
const box = (text: string) => html`<textarea readonly rows="15" cols="40">
${text}</textarea>`;

export function casePage(c: Case, email: Email) {
  return page(
    c.company,
    html`<p><a href="/">All cases</a></p>
      <p>State: ${c.state}</p>
      <p>To: ${email.to_address}</p>
      <p>Subject: ${email.subject}</p>
      <p>Draft of the first email. Nothing has been sent.</p>
      <p>${box(withAssistantLine(email.body))}</p>`,
  );
}
