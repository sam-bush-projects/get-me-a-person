# packages/app

The product: a Cloudflare Worker where the owner manages support cases. Built slice by slice from `docs/specs/email-case-loop.md`.

## Commands

```sh
pnpm --filter @ai-bootstrap/app test       # also run by pnpm check
```

## Map

| Path                 | What it is                                                                |
| -------------------- | ------------------------------------------------------------------------- |
| `src/worker.ts`      | Worker entry. Fetches and caches the Cloudflare Access signing keys.      |
| `src/app.ts`         | `handle()`: sign-in, then origin, then routes.                            |
| `src/auth/access.ts` | `isOwner()`, `isSameOrigin()`: the only sign-in rules.                    |
| `src/pages.ts`       | `html` (escapes every value) and `page()` (security headers).             |
| `src/cases/store.ts` | All SQL.                                                                  |
| `src/db.ts`          | `Db`: the few D1 calls used.                                              |
| `migrations/`        | D1 schema.                                                                |
| `test/helpers.ts`    | `fakeD1()` (runs the real migrations in memory), `testEnv()`, `signIn()`. |
| `wrangler.jsonc`     | Deploy config. Setup by a human: `docs/setup.md`.                         |

## Specs

- `docs/specs/email-case-loop.md` → `test/access.test.ts`, `test/worker.test.ts` (AC-1)

## Gotchas

- New routes go in `handle()` after the sign-in and origin checks. GET changes nothing.
- jose does not enforce an empty issuer or audience: keep the settings check in `isOwner()`.
- Pages have no styles or scripts; the Content-Security-Policy blocks them.
- The repo is public: no account IDs, domains, emails or keys in `wrangler.jsonc` or code.
