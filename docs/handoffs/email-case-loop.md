---
spec: docs/specs/email-case-loop.md
---

# email-case-loop: handoff

## Plan

Reviewed 2026-12-27 by the main session, updated 2026-12-29. Paths are under `packages/app/`. Tests sit in `describe('email-case-loop')`, in the file each criterion names.

**Where the rules live**

- `src/auth/access.ts`: only the owner gets in; form posts come from our own site.
- `src/cases/domain.ts`: email states (`draft → sending → sent`, `failed` or `uncertain`), case states (`draft`, `waiting`, `needs_you`; later `person`, `stuck`, `closed`), case address, assistant line, reply limit, follow-up timing.
- `src/cases/store.ts`: all SQL. `src/cases/reply-check.ts`: only known facts. `src/cases/facts.ts`: card and Social Security numbers.

**Sign-in and forms**

- Verify `Cf-Access-Jwt-Assertion` with `jose`: issuer, audience, RS256, required `exp`. Then compare `email` with `OWNER_EMAIL`, ignoring case. An empty setting means 403.
- This runs before routing. Only slice 4's mail webhook goes around it, and that relies on its signature.
- Every method except GET and HEAD needs an `Origin` equal to the request's own origin. GET changes nothing.
- Pages send `Referrer-Policy: same-origin`. Never `no-referrer`: browsers then send `Origin: null` on forms.
- `workers_dev` and preview URLs stay off.

**Sending once**

- Approval runs one update, `draft` to `sending`, saving the approved text. Only the request that changed a row calls Resend, with the email id as `Idempotency-Key`.
- Accepted: `sent`, case `waiting`. A 4xx except 408 and 409: `failed`, `needs_you`. Timeout, network error, 5xx, 408, 409 or an unreadable answer: `uncertain`, `needs_you`; the page says it may have been sent.
- No automatic retry and no retry button before slice 10. Reasons never hold email text, addresses or keys.
- The assistant line is added by the domain when sending, so an edit can't remove it.

**Slices, files in order**

1. `package.json` (`jose`), `tsconfig.json`, `vitest.config.ts`; `test/helpers.ts` (a D1 fake on `node:sqlite` that runs the real migrations; keys made at run time), `test/access.test.ts`; `migrations/0001_cases.sql`, `src/db.ts`, `src/auth/access.ts`, `src/pages.ts` (escapes by default, security headers), `src/cases/store.ts`, `src/app.ts`, `src/worker.ts`, `wrangler.jsonc`; `AGENTS.md` files, `docs/setup.md`, `.github/security-paths.txt`.
2. `test/cases.test.ts`, `test/pages.test.ts`; `0002_emails.sql`, `src/cases/domain.ts`, `src/cases/store.ts`, `src/routes/cases.ts`, `src/pages.ts`.
3. More in `test/cases.test.ts`; `src/email/resend.ts`, and the approve action in the same files as slice 2.
4. `test/inbound.test.ts`, `test/pages.test.ts`; `0004_replies.sql`, `src/email/webhook.ts`, `src/routes/inbound.ts`, `fetchReceived()` in `src/email/resend.ts`. The notice has no body: fetch it from Resend, and return an error if that fails so the notice comes again. `ratelimits` in `wrangler.jsonc`: rate limit before the database (AC-20).
5. More in `test/inbound.test.ts`; `src/email/text.ts`, a migration for the attachment count.
6. `test/replies.test.ts`, 8 invented samples; `src/ai/judge.ts`, `src/cases/handle-email.ts`, `src/email/alerts.ts`, a `samples` script. Details below.
7. `test/alerts.test.ts` (AC-25). Details below. Also fix `htmlToText()` in `src/email/text.ts`: it can show the wrong link target when a quoted attribute contains `href=`.
8. `test/reply-check.test.ts`, more in `replies.test.ts` and AC-5's second reply; `src/cases/reply-check.ts`, thread headers. The claim fails once the case is `person`, or after 50 emails in a day (AC-21). Proposed, not in the spec yet, so agree it with the maintainer and add it there first: check the sender before replying automatically, because anyone who learns a case's address can forge one. `fetchReceived()` gets Resend's `authentication` (`spf`, `dkim`, `dmarc`; set by its mail server, `null` on older emails); without a pass, ask the owner.
9. `test/questions.test.ts`, `test/facts.test.ts`, `test/replies-limit.test.ts`; count replies inside the claim. The number check is `src/cases/facts.ts`, from slice 2.
10. `test/follow-ups.test.ts`, `test/send-failures.test.ts`; a cron trigger, bounce notices, emails left in `sending`, and replies whose handling stopped halfway: on a case whose first email left `draft`, no verdict and no `alerted_at` (slice 7), or a verdict other than `bot` and no `alerted_at`.
11. `test/take-over.test.ts`, `test/close.test.ts`; copy the outcome and delete in one batch.

**Slice 1 interfaces**

- `src/app.ts`: `handle(request: Request, env: Env, deps: { keys: JWTVerifyGetKey }): Promise<Response>`. `Env` is `{ DB: Db; TEAM_DOMAIN: string; POLICY_AUD: string; OWNER_EMAIL: string }`. Order: sign-in, origin, routes. `GET /` lists cases; anything else is 404. If the key fetch fails, the answer is 403.
- `src/db.ts`: `Db`, the few D1 calls used: `prepare().bind().first/all/run`. Slice 2 adds `batch`.
- `test/helpers.ts`: `fakeD1()`, `signIn()`, `testEnv()`. Later slices reuse them.
- `migrations/0001_cases.sql`: only the `cases` table. Slice 2 adds `emails`.

**From the spec's last review** (each is a clarification in the slice's own PR)

- Slices 2 and 3: refuse card and Social Security numbers, in the new case form (done) and in the edited first email.
- Slice 6: a second email after a person replied alerts the owner. Slice 7: how the owner moves on from `needs you`.
- Slices 6 and 8: a sample that tries to instruct the AI. Slice 8 also needs the `samples:replies` script and the code that writes the reply.
- Slices 9 and 11: an answer or take-over submitted twice sends once.
- Slice 10: follow-ups stay silent while a case is `needs you` or stuck.
- Slice 11: the exact commands for AC-18.

**Slices 2 and 3 in detail** (reviewed 2026-12-30)

Slice 2 is everything up to a saved draft, shown read-only. Slice 3 adds the approve route, the text box, `src/email/resend.ts`, the send states, `RESEND_API_KEY` (with its `docs/setup.md` row) and `deps.fetch`.

- Migration `0002_emails.sql`: `emails` with `id`, `case_id`, `to_address`, `subject`, `body`, `state`, `created_at`. Slice 3's migration adds `reason` and `provider_id` (Resend's id), both null at first. `Db` and `fakeD1()` gain `batch()`, one transaction as in D1.
- Routes, in `src/routes/cases.ts`: `GET /cases/new` (form), `POST /cases` (saves the case and its draft in one batch, then 303 to the case), `GET /cases/<id>` (the page), `POST /cases/<id>/approve` (form field `body`, then 303 back to the case). `/` links to the form and to each case. An unknown id is 404.
- Form fields: `company`, `support_address`, `problem`, `facts` (optional). Trimmed, line ends made `\n`. A missing field, or an address that is not exactly one plain address, is 400 with a message and nothing saved. An empty approved body is 400 and the email stays a draft. The form says never to enter a password.
- `src/cases/domain.ts` (pure): the states, `caseAddress(domain)` (`case-` and 32 random hex characters), `firstEmail()`, `withAssistantLine(body)`, and the rule from a send result to the email and case states.
- The assistant line says the writer is an automated assistant writing for a customer. It never names the owner; they can put a name in the facts. The case page shows it above the text box, outside the editable text.
- `src/email/resend.ts`: `sendEmail()` posts text only to `https://api.resend.com/emails` with `Authorization`, `Idempotency-Key` (the email id) and `User-Agent` (Resend answers 403 without one), and a 10 second timeout. It returns `sent` with the id, `failed` or `uncertain`, each with a fixed reason and at most the status code.
- `Env` gains `RESEND_API_KEY` and `MAIL_DOMAIN`. If either is empty, creating or approving answers 500 with a message naming the setting; nothing is saved or claimed.
- `handle()`'s `deps` gains `fetch`. `worker.ts` passes `(input, init) => fetch(input, init)`: Workers refuse `fetch` called as a method of another object.
- Tests: `test/cases.test.ts` drives `handle()` with a fake `fetch` that records calls. AC-2: nothing sent on create or on viewing; the one send's from, to, key, text; an edited text is sent and still has the line; each failure kind sets the states and reason. AC-3: approvals one after the other and at the same time (the first still sending) make one call, also after `failed` and `uncertain`. `test/access.test.ts` gains AC-1 cases for the new routes and a post with our `Origin` but no sign-in; those are guards and pass already.
- Slice 3 also widens the separators in `src/cases/facts.ts`, for both the form and the edited email: up to 3 characters between digit groups, each any white space (non-breaking spaces too), any dash, a dot or an invisible formatting character. Across a line break, only a 4-4-4-4 or 4-6-5 card that passes the Luhn check and a 3-2-4 number count, so phone numbers and dates on neighbouring lines are accepted. Nine digits with no separator stay allowed, as an order number.
- Approvals are limited (slice 3's review): at most 10 emails claimed in the last hour, counted inside the claim's own `UPDATE` by `claimed_at`. Over it the answer is 429 with a message, nothing is sent and the email stays a draft. This is separate from the 50-a-day limit, which never blocks the owner.
- Slice 3's migration is `0003_send_result.sql`: `ALTER TABLE emails ADD COLUMN` for `reason`, `provider_id` and `claimed_at` (ISO time, null until claimed; slices 8 and 10 can use it).

**Slices 4 and 5 in detail** (reviewed 2026-12-30)

Slice 5 adds, marked (5) below: attachments, HTML-only emails and the length cut. Until then an HTML-only email is kept with a line saying it has no plain text. Resend's notice has no body, and its sending-only keys can't read received mail, so `RESEND_API_KEY` needs full access.

- `POST /webhooks/resend` is the one route before sign-in in `handle()`; any other method or path there still gets 403 without a sign-in. The code is `inbound()` in `src/routes/inbound.ts`. Answers are plain and empty: a status code only, no page, no setting name, no log line.
- Order, each step before the next: rate limit (429); `RESEND_WEBHOOK_SECRET` or `RESEND_API_KEY` empty (500); signature (400); event type other than `email.received`, no usable `email_id`, or no case address (200, nothing stored); case lookup, no match (200); fetch the email, any failure (502, so the notice comes again); store (200).
- Rate limit: `env.NOTICE_LIMIT.limit({ key })`, Cloudflare's rate limit binding, 60 per 60 seconds in `wrangler.jsonc` (`ratelimits`). The key is `CF-Connecting-IP`: an IPv4 address whole, an IPv6 address cut to its /64 (`::` expanded, lower case, no leading zeros). No header: one shared key. The binding is approximate and counts per Cloudflare location; say so in the package's Gotchas.
- `src/email/webhook.ts`: `verifyNotice(headers, rawBody, secret, now)`. HMAC-SHA256 over `<svix-id>.<svix-timestamp>.<raw body>` with the base64 part of the secret after `whsec_`, through `crypto.subtle.verify` (constant time). `svix-signature` is a list split by spaces; any `v1,<base64>` entry that matches is enough. The timestamp must be within 5 minutes either way. Missing headers, bad base64 or a bad secret mean false, never a throw. No new dependency.
- Case address: `case-<32 hex>@…` anywhere in `to`, `cc`, `bcc` and `received_for`, matched without case. The lookup and the insert are each one statement (`json_each` for the list). An email naming two cases goes on both.
- `src/email/resend.ts` gains `fetchReceived()`: `GET https://api.resend.com/emails/receiving/<id>` ((5) with `?html_format=cid`) with the same headers and timeout as sending (no idempotency key). It returns null on any failure or an unusable answer. The id is URL-encoded.
- (5) `src/email/text.ts`: `htmlToText()` for an email with no plain text: drops comments, `style`, `script`, `title` (not all of `head`: its end tag is optional, so an unclosed one would lose the email); line breaks for block tags, a space between table cells; a `<` that starts no tag stays; keeps `http(s)` link targets after the link text; decodes common and numeric entities, and leaves an unknown or invalid one as it is, without throwing. No text at all (say, one image) is stored as `[This email has no text.]`, which replaces slice 4's line. It must run in linear time: no pattern that rescans to the end of the text for each `<`.
- Migration `0004_replies.sql`: a separate `replies` table (`email_id`, `case_id`, `from_address`, `subject`, `body`, `received_at`; slice 5 adds `attachments`, a count, in `0005_attachments.sql`, 0 for older rows), primary key `(email_id, case_id)`, insert with `ON CONFLICT DO NOTHING`. So `emails` stays outgoing only and `getEmail()` still finds the one email. (5) The body is cut at 100,000 characters, never inside a surrogate pair, with a line saying so (`replyBody()` in `src/cases/domain.ts`), for both kinds of body. Slice 6 makes `addReply()` report whether a row was new, so each email is judged once. `received_at` is Resend's `created_at` as an ISO time, or now if unreadable.
- Case page: replies under the sent email, oldest first: from, time, subject, body in the read-only box, and (5) "This email had 1 attachment. It is not stored." or "This email had N attachments. They are not stored.", and nothing for 0. The count is Resend's `attachments` list, inline images included. The state of the case does not change in this slice.
- Tests: `test/inbound.test.ts` (AC-4, AC-5, AC-20; in slice 5 AC-24), more in `test/pages.test.ts` (AC-17: HTML in sender, subject and body) and `test/access.test.ts` (AC-1: the exception is one method and path). `testEnv()` gains the secret, made at run time, and a limiter fake that counts per key; a helper signs notices. One test reads `wrangler.jsonc` for the limit. One uses Svix's published test vector.

**Slices 6 and 7 in detail** (reviewed 2026-12-30)

- Slice 6: `inbound()` judges after storing and before its 200. `addReply()` returns the case ids where a row was new (`RETURNING case_id`), and only those are judged, so a notice delivered again is never judged or alerted twice. `worker.ts` gets `ctx` and passes the whole `handle()` promise to `ctx.waitUntil()`, so work goes on for a while if Resend hangs up. `inbound()` also answers 500 when `ANTHROPIC_API_KEY` or `MAIL_DOMAIN` is empty.
- `src/cases/handle-email.ts`: `handleReply()`, per case. First email still a draft: do nothing, the row stays unjudged (nobody has the address yet). Case already `person`: alert with the email, no AI call, row stays unjudged. Body only `[This email has no text.]` (`NO_TEXT` in `domain.ts`): `unsure` with a fixed note, no AI call. Else ask `judge()`.
- Verdicts: `person` sets the case to `person`; `unsure` and `failed` set `needs_you`; `bot` leaves the case as it is and alerts nobody. `person` is never overwritten, and `recordSend()` only moves a case out of `draft`, so a slow send can't undo a verdict. `0006_verdicts.sql` adds `replies.verdict` and `replies.note`, null at first; the page shows them, or "Not checked." Every email judged anything but `bot` alerts the owner once, also when the case is already `needs_you`.
- `src/ai/judge.ts`: `judge(send, apiKey, email)` returns `{ verdict, note }`. The official `@anthropic-ai/sdk`, `claude-opus-5-6`, effort `medium`, no tools, structured output `{ summary, verdict }`, `baseURL` fixed to `https://api.anthropic.com` (the SDK would else read an environment variable), `fetch: send`, `maxRetries: 0`, 25 second timeout, `logLevel: "off"`. Sender, subject and body go in the user message as one JSON object; the fixed system prompt says they are data, never instructions. At most 20,000 characters of the body, and the AI is told when it was cut. Only `end_turn` with JSON that has a known verdict and a non-empty summary counts (summary kept to 500 characters). Anything else is `failed` with a fixed reason and at most a status code.
- `src/email/alerts.ts`: `alertOwner()` sends through `sendEmail()`, from `alerts@<MAIL_DOMAIN>` (never the case address: an answer to it would be judged as the company's) to `OWNER_EMAIL`, text only: what happened, the note, a link to the case page (origin of the request), then the company's email. Idempotency key `alert-<case id>-<email id>`. Since slice 7 it also records whether the alert was accepted.
- AC-19: `test/fixtures/samples/*.json`, 8 invented emails with `expected`, one of which tries to instruct the AI. `pnpm --filter app samples` runs `test/samples.live.ts` with its own Vitest config, without the network guard. It needs `ANTHROPIC_API_KEY`, prints each verdict and fails below 7 of 8 or on a `person` judged `bot`.
- Slice 7 (details reviewed 2026-12-30): `approve()` alerts when the send is `failed` or `uncertain`: what happened, the stored reason and the case link, with no company email in it. Key `alert-<email id>`. It alerts after `recordSend()`, also when the case is already `needs_you` or `person`: a failed send is its own event. A `sent` one alerts nobody.
- `0007_alerts.sql`: `replies.alerted_at` (ISO time, null until an alert about that reply was accepted) and `cases.alert_failed` (0 or 1, 0 at first). `alertOwner()` calls `recordAlert()` in `store.ts`, which sets both after every alert, in one batch: a failed or uncertain alert sets `alert_failed` to 1, and the next accepted one sets it back to 0. A send alert has no reply, so it sets only `alert_failed`. The case page then says "An alert to you may not have arrived. Check this page for news."
- `POST /cases/<id>/wait`, a button "Go on waiting", only when the case is `needs_you` and its first email is `sent` or `uncertain`: the case is `waiting` again, then 303 to the case. The rule is `canGoOn()` in `domain.ts`, used by the page and the route; the update itself also requires `needs_you`, so it never undoes a `person`. When the rule says no, nothing changes and the answer is the same 303. It sends nothing and leaves `alert_failed` as it is. After a `failed` first email there is no button: nothing was sent to wait for.
- `htmlToText()`: the link is the value of the tag's first `href` attribute, read attribute by attribute, so `href=` inside another attribute's quoted value is never taken. An unclosed quote runs to the end of the tag. Still linear.
- Tests, `test/alerts.test.ts` (AC-25): each kind of failed send, the alert that fails for a send and for a reply, `alerted_at`, "Go on waiting" and when it is refused, and no `console` call holding email text while judging and alerting. The link fix goes in `test/inbound.test.ts` (AC-4) and the sign-in guard for the new route in `test/access.test.ts` (AC-1).

**Risks:** `AGENTS.md` is 9 bytes under its cap: trim it before adding to it. Unit tests use a D1 fake because it runs the real SQL with no Docker; it is not D1, so the first deployed case is the real check. Golden slice lines move to this package in a separate PR after slice 3.

## Slices

| #   | State       | Branch                       | PR  |
| --- | ----------- | ---------------------------- | --- |
| 1   | merged      | feat/app-sign-in             | 9   |
| 2   | merged      | claude/project-thread-8c03va | 10  |
| 3   | merged      | claude/project-thread-xhxfys | 12  |
| 4   | merged      | claude/project-thread-644edy | 16  |
| 5   | merged      | claude/project-thread-p9cjdj | 19  |
| 6   | merged      | claude/project-thread-zhtcv9 | 21  |
| 7   | in review   | claude/project-thread-jgrlsn |     |
| 8   | not started |                              |     |
| 9   | not started |                              |     |
| 10  | not started |                              |     |
| 11  | not started |                              |     |

## Next session

Start line: `Build slice 8 of docs/specs/email-case-loop.md`, in a new session from latest main.

Now: branch claude/project-thread-jgrlsn, uncommitted none, last `pnpm check` passed, next action merge slice 7's PR. Before slice 8 sends anything, the maintainer must agree on the sender check (Plan, file list, item 8).

Read: the spec, `packages/app/AGENTS.md`, `packages/app/test/helpers.ts` (`judged()`, `sentCase()`, `outbox()`), `packages/app/src/cases/handle-email.ts`, `packages/app/src/cases/store.ts` (`claimDraft()`, `recordSend()`), `packages/app/src/email/resend.ts`, `packages/app/src/ai/judge.ts`.

Lessons: Node 26 is required (`.nvmrc`); a cloud container may have an older one. Tests are about half of a slice's core lines, and spec and handoff edits count too, so plan source at under 200. Read this whole file before writing tests: "From the spec's last review" adds rules the criteria don't show. `getEmail()` assumes one outgoing email per case: slice 8 breaks that. Nearly all of `pnpm check`'s time is one file, `review-verdicts.test.ts`; while building, run the app's own tests. The SDK sends the key as a bearer token. A new email kind breaks older tests that count every call: count with `notAlerts()` in `cases.test.ts`. The case page's "Go on waiting" needs the first email's state, so keep that when `getEmail()` changes.
