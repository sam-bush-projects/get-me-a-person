# packages/app

The product: a Cloudflare Worker where the owner manages support cases. Built slice by slice from `docs/specs/email-case-loop.md`.

## Commands

```sh
pnpm --filter @ai-bootstrap/app test       # also run by pnpm check
ANTHROPIC_API_KEY=... pnpm --filter app samples  # real model on test/fixtures/samples (AC-19)
ANTHROPIC_API_KEY=... pnpm --filter app samples:replies  # prints its replies to read (AC-22)
```

## Map

| Path                 | What it is                                                                                                                                                                                                                                                          |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/worker.ts`      | Worker entry. Fetches and caches the Cloudflare Access signing keys; hourly recovery and follow-ups.                                                                                                                                                                |
| `src/app.ts`         | `handle()`: the mail notice, else sign-in, origin, routes.                                                                                                                                                                                                          |
| `src/routes/`        | `cases.ts`: the case pages and actions. `inbound.ts`: the mail notices.                                                                                                                                                                                             |
| `src/cases/`         | `domain.ts`: states, address, texts, limits. `facts.ts`: refused numbers. `store.ts`: all SQL. `handle-email.ts`: judge, ask, answer, alert. `deliver.ts`: send, record, alert. `follow-up.ts`, `recover.ts`: the hourly run. `reply-check.ts`: only given details. |
| `src/email/`         | `resend.ts`: all calls to Resend. `webhook.ts`: notice signature. `text.ts`: HTML to text. `alerts.ts`: to the owner.                                                                                                                                               |
| `src/ai/`            | `judge.ts`: the one call to Claude, person or bot. `write-reply.ts`: the answer to a bot.                                                                                                                                                                           |
| `src/auth/access.ts` | `isOwner()`, `isSameOrigin()`: the only sign-in rules.                                                                                                                                                                                                              |
| `src/pages.ts`       | `html` (escapes every value), `page()` (headers) and the views.                                                                                                                                                                                                     |
| `src/db.ts`          | `Db`: the few D1 calls used.                                                                                                                                                                                                                                        |
| `migrations/`        | D1 schema.                                                                                                                                                                                                                                                          |
| `test/helpers.ts`    | `fakeD1()` (runs the real migrations in memory), `testEnv()`, `signIn()`.                                                                                                                                                                                           |
| `wrangler.jsonc`     | Deploy config. Setup by a human: `docs/setup.md`.                                                                                                                                                                                                                   |

## Specs

- `docs/specs/email-case-loop.md` → `test/access.test.ts`, `test/worker.test.ts` (AC-1, AC-7, AC-13, AC-14); `test/cases.test.ts` (AC-2, AC-3), `test/pages.test.ts` (AC-17), `test/inbound.test.ts` (AC-4, AC-5, AC-20, AC-24), `test/replies.test.ts` (AC-5, AC-6, AC-7, AC-9), `test/replies-limit.test.ts` (AC-12, AC-21), `test/reply-check.test.ts` (AC-8), `test/questions.test.ts` (AC-10, AC-23), `test/facts.test.ts` (AC-11), `test/replies.live.ts` (AC-22, live), `test/alerts.test.ts` (AC-25), `test/send-failures.test.ts` (AC-14), `test/recover.test.ts` (a stop: AC-5, AC-7, AC-10, AC-14, AC-25), `test/follow-ups.test.ts` (AC-7, AC-13, AC-21, AC-25, AC-26), `test/samples.live.ts` (AC-19, live), `test/take-over.test.ts` (AC-15), `test/close.test.ts` (AC-16)

## Gotchas

- New routes go in `src/routes/`, called from `handle()` after the sign-in and origin checks. GET changes nothing.
- `POST /webhooks/resend` is the one route before sign-in. Its answers and logs hold no detail.
- The notice limit is approximate and counted per Cloudflare location.
- `emails` is outgoing mail, `replies` is incoming. In `emails`, an answer has `answers`, a follow-up has `follow_up` 1, and the first email has neither.
- The follow-up clock is computed by `followUpStep()` from stored times, never stored itself. Silence makes a case `stuck`; the 6-reply limit stays `needs_you`, so an email from the company can't end it.
- Only a new `replies` row is judged, and `person` is never overwritten. Email text goes to the AI as data. Never log or store an SDK error message.
- A take-over is an `emails` row with `answers` and `take_over` 1: at most one per case, and it counts towards the hourly limit.
- `markPerson()` changes only a judged email: a verdict still to come would undo the mark.
- `htmlToText()` reads hostile input: keep every pattern linear. Attachments are only counted, never fetched.
- Every alert goes through `alertOwner()`, which records whether it was accepted. A write that makes a case need the owner sets `alert_due` with the state; an accepted alert clears it.
- A stop can fall between any two writes: what belongs together goes in one batch. A reply is unfinished with no verdict and no alert, or `bot` with no outcome.
- Send only after `claimDraft()`, `claimReply()` or `claimTakeOver()` returns true, through `deliver()`. A follow-up is sent only after `claimFollowUp()`: a null `claimed_at` is the daily limit, recorded with `settle()`, not sent. No email is ever sent again: `recoverAll()` settles one left in `sending` for `HALFWAY`.
- `claimDraft()` and `claimTakeOver()` also enforce the hourly limit (`MAX_APPROVALS_PER_HOUR`). False with nothing claimed by another caller means over it: 429.
- `isFromCompany()` is the only sender check: an email that fails it gets no reply and is no source of details.
- `claimReply()` enforces the daily limit (`MAX_SENDS_PER_DAY`), which never stops the owner. Automatic replies don't count towards the hourly one.
- Reasons stored and shown are fixed text plus a status code. The AI's question is in `questions`, never in an outcome.
- A case has at most one open question (`questions.answer` is null), only while it is `needs_you` or `person`. A newer email that needs the owner replaces or deletes it, an older one never does; `goOn()`, a bounce and a send that was not accepted always delete it.
- Go on after an answer only when `claimAnswer()` returns true. `answerHeld()` then takes the last bot email held behind the question, found by its stored `HELD` outcome: don't change that text.
- A case gets at most `MAX_REPLIES_PER_CASE` automatic replies: `answerBot()` and `claimReply()` both check.
- A second alert about one email needs its own idempotency key (`again` in `alertOwner()`): the question's id, the recovery's time, or `again` for the unchanging after-a-person alert.
- A bounce makes a `sent` email `failed`. A notice that matches no `sent` email answers 503 while that case has one in `sending`. After an unclear send there is no Resend id: the notice then goes to the last `uncertain` email to the same address (`findUnclear()`).
- `closeCase()` deletes a case in one batch and keeps `closed_cases` and, for the limits, `closed_sends`. Both limits count the `sends` view.
- A case can be closed during a slow call: null-check `getCase()` and `getEmail()` after one.
- `worker.ts` wraps `fetch`: Workers refuse it when called as a method of another object.
- A textarea's value needs one line break after the opening tag and no other added space.
- jose does not enforce an empty issuer or audience: keep the settings check in `isOwner()`.
- Pages have no styles or scripts; the Content-Security-Policy blocks them.
- The repo is public: no account IDs, domains, emails or keys in `wrangler.jsonc` or code.
