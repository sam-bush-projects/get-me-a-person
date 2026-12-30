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
- This runs before routing. Only slice 3's mail webhook goes around it, and that relies on its signature.
- Every method except GET and HEAD needs an `Origin` equal to the request's own origin. GET changes nothing.
- Pages send `Referrer-Policy: same-origin`. Never `no-referrer`: browsers then send `Origin: null` on forms.
- `workers_dev` and preview URLs stay off.

**Sending once**

- Approval runs one update, `draft` to `sending`, saving the approved text. Only the request that changed a row calls Resend, with the email id as `Idempotency-Key`.
- Accepted: `sent`, case `waiting`. A 4xx except 408 and 409: `failed`, `needs_you`. Timeout, network error, 5xx, 408, 409 or an unreadable answer: `uncertain`, `needs_you`; the page says it may have been sent.
- No automatic retry and no retry button before slice 7. Reasons never hold email text, addresses or keys.
- The assistant line is added by the domain when sending, so an edit can't remove it.

**Slices, files in order**

1. `package.json` (`jose`), `tsconfig.json`, `vitest.config.ts`; `test/helpers.ts` (a D1 fake on `node:sqlite` that runs the real migrations; keys made at run time), `test/access.test.ts`; `migrations/0001_cases.sql`, `src/db.ts`, `src/auth/access.ts`, `src/pages.ts` (escapes by default, security headers), `src/cases/store.ts`, `src/app.ts`, `src/worker.ts`, `wrangler.jsonc`; `AGENTS.md` files, `docs/setup.md`, `.github/security-paths.txt`.
2. `test/cases.test.ts`; `src/cases/domain.ts`, `src/cases/store.ts`, `src/email/resend.ts`, `src/routes/cases.ts`, `src/pages.ts`.
3. `test/inbound.test.ts`, `test/pages.test.ts`; a migration, `src/email/webhook.ts`, `src/routes/inbound.ts`. The notice has no body: fetch it from Resend, and return an error if that fails so the notice comes again. Rate limit before the database (AC-20).
4. `test/replies.test.ts`, 8 invented samples; `src/ai/judge.ts`, `src/cases/handle-email.ts`, `src/email/alerts.ts`, a `samples` script.
5. `test/reply-check.test.ts`, more in `replies.test.ts` and AC-5's second reply; `src/cases/reply-check.ts`, thread headers. The claim fails once the case is `person`, or after 50 emails in a day (AC-21).
6. `test/questions.test.ts`, `test/facts.test.ts`, `test/replies-limit.test.ts`; count replies inside the claim. The number check covers the create form too.
7. `test/follow-ups.test.ts`, `test/send-failures.test.ts`; a cron trigger, bounce notices, emails left in `sending`.
8. `test/take-over.test.ts`, `test/close.test.ts`; copy the outcome and delete in one batch.

**Slice 1 interfaces**

- `src/app.ts`: `handle(request: Request, env: Env, deps: { keys: JWTVerifyGetKey }): Promise<Response>`. `Env` is `{ DB: Db; TEAM_DOMAIN: string; POLICY_AUD: string; OWNER_EMAIL: string }`. Order: sign-in, origin, routes. `GET /` lists cases; anything else is 404. If the key fetch fails, the answer is 403.
- `src/db.ts`: `Db`, the few D1 calls used: `prepare().bind().first/all/run`. Slice 2 adds `batch`.
- `test/helpers.ts`: `fakeD1()`, `signIn()`, `testEnv()`. Later slices reuse them.
- `migrations/0001_cases.sql`: only the `cases` table. Slice 2 adds `emails`.

**From the spec's last review** (each is a clarification in the slice's own PR)

- Slice 2: refuse card and Social Security numbers in the problem and the edited first email.
- Slice 4: how the owner moves on from `needs you`; a second email after a person replied alerts the owner. Also `test/alerts.test.ts`.
- Slices 4 and 5: a sample that tries to instruct the AI. Slice 5 also needs the `samples:replies` script and the code that writes the reply.
- Slices 6 and 8: an answer or take-over submitted twice sends once.
- Slice 7: follow-ups stay silent while a case is `needs you` or stuck.
- Slice 8: the exact commands for AC-18.

**Risks:** `AGENTS.md` is 35 bytes under its cap: trim it before adding to it. Unit tests use a D1 fake because it runs the real SQL with no Docker; it is not D1, so the first deployed case is the real check. Golden slice lines move to this package in a separate PR after slice 2.

## Slices

| #   | State       | Branch           | PR  |
| --- | ----------- | ---------------- | --- |
| 1   | in review   | feat/app-sign-in |     |
| 2   | not started |                  |     |
| 3   | not started |                  |     |
| 4   | not started |                  |     |
| 5   | not started |                  |     |
| 6   | not started |                  |     |
| 7   | not started |                  |     |
| 8   | not started |                  |     |

## Next session

Start line: `Build slice 2 of docs/specs/email-case-loop.md`, in a new session from latest main.

Now: branch feat/app-sign-in, uncommitted none, last `pnpm check` passed, next action merge slice 1's PR.

Read: the spec, `packages/app/AGENTS.md`, `packages/app/test/helpers.ts`.

Lessons: Node 26 is required (`.nvmrc`); a cloud container may have an older one. Slice 1 came to about 450 lines against 390 estimated, so plan slice 2 tightly.
