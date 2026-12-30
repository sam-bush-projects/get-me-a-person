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
