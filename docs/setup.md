# Human setup ledger

Every step only a human can do, in one place. An agent never does these steps; it gives the command, and after the human runs it, checks the result with the Verify command and updates this file.

- A PR that needs a new human step adds a row here, as well as listing it under Risks.
- State is as last verified. Update the date when you check.
- `pnpm setup:check` checks the repository settings below (ruleset, secret scanning, template flag, labels, auto-merge) and lists pending live procedures. The script passes `--no-template`, because this repo is not a template. Run it where `gh` is signed in; the sandbox hides `GH_TOKEN`.

## Repository settings

Last verified 2026-12-29 against `sam-bush-projects/get-me-a-person`, with `setup-check --no-template` (5 ok, 0 fail).

| Step                                                                 | Command (human)                                                                                                                                                                                                                                                                                                                     | Verify (anyone)                                                                                                                                                                               | State                                |
| -------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------ |
| Apply the `main` ruleset from the file                               | No ruleset yet: `gh api -X POST repos/sam-bush-projects/get-me-a-person/rulesets --input docs/github/ruleset-main.json`. One made in the UI: `gh api -X PUT repos/sam-bush-projects/get-me-a-person/rulesets/<id> --input docs/github/ruleset-main.json`. Not while the merge queue is on: the file has no queue rule (notes below) | `gh api repos/sam-bush-projects/get-me-a-person/rulesets/<id> --jq '[.rules[].type], .bypass_actors'` lists `deletion`, `non_fast_forward`, `pull_request`, `required_status_checks` and `[]` | done 2026-12-27 (ruleset `30610293`) |
| Require `pr-title` in the live `main` ruleset, only if it is missing | Run the command under "Require `pr-title`" below (with the ruleset's ID). Or in the UI: Settings, Rules, `main`, Require status checks, add `pr-title`                                                                                                                                                                              | `gh api repos/{owner}/{repo}/rules/branches/main --jq '.[].parameters.required_status_checks[]?.context'` prints `check` and `pr-title`                                                       | done 2026-12-27 (in the file)        |
| Secret scanning and push protection                                  | `gh api -X PATCH repos/sam-bush-projects/get-me-a-person -f "security_and_analysis[secret_scanning][status]=enabled" -f "security_and_analysis[secret_scanning_push_protection][status]=enabled"`                                                                                                                                   | `gh api repos/sam-bush-projects/get-me-a-person --jq .security_and_analysis` shows both `enabled`                                                                                             | done 2026-12-27                      |
| `retro` label                                                        | `gh label create retro`                                                                                                                                                                                                                                                                                                             | `gh label list --search retro`                                                                                                                                                                | done 2026-12-27                      |
| `template-sync` label, if there's a ledger                           | `gh label create template-sync -R <owner>/<repo>`                                                                                                                                                                                                                                                                                   | `gh label list -R <owner>/<repo> --search template-sync`                                                                                                                                      | done 2026-12-27                      |
| CI AI reviewer (optional, costs your plan)                           | `claude setup-token`, then `gh secret set CLAUDE_CODE_OAUTH_TOKEN`; `gh label create ai-review`; `gh workflow enable ai-review.yml`                                                                                                                                                                                                 | `gh secret list` names the secret; `gh workflow list` shows `ai-review` active                                                                                                                | optional, not set up                 |
| Merge queue (optional, org-owned repos)                              | `gh api -X POST repos/{owner}/{repo}/rulesets --input docs/github/ruleset-merge-queue.json`, only if the queue is off. Read the merge queue notes below first                                                                                                                                                                       | `gh api repos/{owner}/{repo}/rules/branches/main --jq '.[].type'` lists `merge_queue`                                                                                                         | done 2026-12-29 (ruleset `30765978`) |
| Allow auto-merge, if the merge queue is on                           | `gh api -X PATCH repos/{owner}/{repo} -F allow_auto_merge=true`. Without it GitHub refuses `pnpm pr:queue`, even with the queue on                                                                                                                                                                                                  | `gh api repos/{owner}/{repo} --jq .allow_auto_merge` prints `true`                                                                                                                            | done 2026-12-29                      |
| Claude credential for `conflict-autofix`                             | `claude setup-token`, then `gh secret set CLAUDE_CODE_OAUTH_TOKEN` and paste the token (the CI AI reviewer uses the same secret)                                                                                                                                                                                                    | `gh secret list` names it                                                                                                                                                                     | optional, not set up                 |
| Claude GitHub App for `conflict-autofix`                             | Install https://github.com/apps/claude on the repository                                                                                                                                                                                                                                                                            | The repository is listed in the app's installation settings                                                                                                                                   | optional, not set up                 |
| `conflict-autofix` labels                                            | `gh label create conflict-autofix-failed`; `gh label create no-conflict-autofix`                                                                                                                                                                                                                                                    | `gh label list` shows both (`--search conflict-autofix` misses one)                                                                                                                           | optional, not set up                 |

Use the ruleset file, not the GitHub UI. The UI is easy to leave half-saved, and the file is what pr-loop AC-9 tests.

Require `pr-title` (adds the check to the live rules, so the `merge_queue` rule stays; safe to run twice):

```sh
gh api repos/{owner}/{repo}/rulesets/30610293 |
  jq '{name, target, enforcement, conditions, bypass_actors, rules} |
    (.rules[] | select(.type == "required_status_checks").parameters.required_status_checks) |=
      if any(.context == "pr-title") then . else . + [{"context": "pr-title"}] end' |
  gh api -X PUT repos/{owner}/{repo}/rulesets/30610293 --input -
```

A PR opened before `pr-title.yml` merged may wait for the check: edit its title to start it.

Merge queue notes:

- The queue is on here since 2026-12-29, in its own `merge-queue` ruleset.
- Don't `PUT` `ruleset-main.json` over that ruleset while the queue is on: the file has no queue rule, so it turns the queue off. To add one check, use the Require `pr-title` command above as the pattern.
- `ruleset-merge-queue.json` sets a 15-minute check timeout, the same as the CI job timeout, so a slow or late-starting run can drop a PR from the queue. Consider raising it before you apply the file.
- To turn the queue off where it is a rule inside `main`, remove that rule. Never delete that ruleset: it also holds the branch protection. Where the queue came from the file, delete only its own `merge-queue` ruleset: `gh api -X DELETE repos/{owner}/{repo}/rulesets/<id>`.

## Machines and sessions

| Step                                               | Command (human)                                                                                                                                                                                                                                                                                                                              | Verify                                                                         | State                                                                              |
| -------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------- |
| Node 26                                            | None on the `claude` VM. Cloud threads start on Node 22. In each: `. /opt/nvm/nvm.sh --no-use && nvm install 26`, then `npm i -g` the pnpm version in `packageManager`, and link both into `~/.local/bin`, which is ahead of Node 22 on the agent's `PATH`. To stop repeating it, put those commands in the cloud environment's setup script | `node -v` prints `v26.`                                                        | done on the `claude` VM (2026-12-26, v26.15.0); needed in each cloud thread        |
| Node and pnpm on the bare `PATH` (pre-commit hook) | Link `node` and `pnpm` into `~/.local/bin`, or point `SIMPLE_GIT_HOOKS_RC` at a file that exports `PATH`                                                                                                                                                                                                                                     | `env -i PATH=/usr/bin:/bin sh -c 'command -v pnpm'` (or commit a no-op change) | done on the `claude` VM                                                            |
| Sandbox dependencies (Linux)                       | `sudo apt-get install -y bubblewrap socat`                                                                                                                                                                                                                                                                                                   | `command -v bwrap socat`                                                       | done on the `claude` VM                                                            |
| `jq`                                               | `sudo apt-get install -y jq`. The `cross-pr-conflicts` AC-9 tests in `pnpm check` run the workflow's shell with the real `jq`                                                                                                                                                                                                                | `jq --version` prints a version                                                | already in cloud threads and GitHub's `ubuntu-latest`; to check on the `claude` VM |
| Ubuntu 24.04+: let `bwrap` create user namespaces  | Give `bwrap` an AppArmor profile with `userns` (Ubuntu's [user namespace restriction](https://discourse.ubuntu.com/t/understanding-apparmor-user-namespace-restriction/58007))                                                                                                                                                               | In a sandboxed Claude session, `git status` works                              | done on the `claude` VM                                                            |
| Cloud environment, single-repo sessions            | Add `apt-get install -y bubblewrap socat` to the environment's setup script                                                                                                                                                                                                                                                                  | A new cloud session on `main` starts                                           | not needed for claude.ai project threads, which don't load `.claude/settings.json` |
| GitHub MCP token                                   | `read -rs GITHUB_MCP_PAT && export GITHUB_MCP_PAT` in the shell that starts Claude Code (scopes: GitHub MCP token, below)                                                                                                                                                                                                                    | `/mcp` in Claude Code shows `github` connected                                 | pending: needs a new token for this repository                                     |
| Remove an unexpected `.claude/settings.local.json` | Delete it if you didn't create it: it can auto-approve MCP servers                                                                                                                                                                                                                                                                           | `ls .claude/settings.local.json` fails                                         | check on each machine                                                              |

Status line: the project `statusLine` replaces your own. To keep yours, set `statusLine` in `.claude/settings.local.json`; you lose the usage warning unless your script pipes its stdin to `.claude/hooks/run.sh statusline`.

## GitHub MCP token

- A fine-grained personal access token, for this repository only, with read-only permissions: Metadata, Contents, Issues, Pull requests, Actions.
- Load it into the shell that starts Claude Code:

  ```sh
  read -rs GITHUB_MCP_PAT && export GITHUB_MCP_PAT
  ```

- Never put the token in a file: not `.mcp.json`, not a dotfile, not `~/.bashrc`, not shell history.
- One exception (product owner, 2026-12-13): a token file outside every repo, such as `~/.config/claude-mcp/github-token`, read by a `claude` shell function at launch. It needs `chmod 600`, and the human's `~/.claude/settings.json` must deny reading it:

  ```json
  {
    "permissions": { "deny": ["Read(~/.config/claude-mcp/**)"] },
    "sandbox": { "filesystem": { "denyRead": ["~/.config/claude-mcp/"] } }
  }
  ```

  Excluded commands (`gh`, `git push`, …) run outside the sandbox and can still read it.

- Without `GITHUB_MCP_PAT` the server does not connect; the rest of the session works. Cloud sessions have no token and use `gh` as before.

## App deployment

None of these is needed until slice 16's deploy. Run `wrangler` in `packages/app`. Keep real IDs, domains and emails out of this public repo.

| Step                       | Command (human)                                                                                                                                                                                                         | Verify                                                           | State   |
| -------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------- | ------- |
| D1 database and migrations | `npx wrangler d1 create get-me-a-person`; put its ID in `wrangler.jsonc` at deploy time, uncommitted; `npx wrangler d1 migrations apply DB --remote`                                                                    | `npx wrangler d1 migrations list DB --remote` shows none left    | pending |
| First deploy               | `npx wrangler deploy`. The app answers 403 to everyone until sign-in is set up. A secret set later takes effect without a new deploy                                                                                    | `npx wrangler deployments list` shows it                         | pending |
| The site's address         | Give the Worker a custom domain in the Cloudflare dashboard (`workers.dev` is off)                                                                                                                                      | The address answers, with 403 before sign-in is set up           | pending |
| Cloudflare Access          | Zero Trust, Access: add a self-hosted application for that address, allowing only your email. Copy its audience (AUD) tag                                                                                               | Opening the address asks you to sign in                          | pending |
| Worker secrets for sign-in | `npx wrangler secret put <name>` for `TEAM_DOMAIN` (`https://<team>.cloudflareaccess.com`, no trailing slash), `POLICY_AUD` (the AUD tag) and `OWNER_EMAIL`                                                             | `npx wrangler secret list` names all three                       | pending |
| Sending domain             | Choose the domain cases send from (ask the maintainer before any DNS change). `npx wrangler secret put MAIL_DOMAIN`                                                                                                     | `npx wrangler secret list` names it                              | pending |
| Resend API key             | In Resend, verify the sending domain (the row above; ask the maintainer before any DNS change) and create a full-access API key (sending-only keys can't read received email). `npx wrangler secret put RESEND_API_KEY` | `npx wrangler secret list` names it                              | pending |
| Receiving mail             | Turn on receiving for the case domain in Resend and add its MX record (ask the maintainer before any DNS change)                                                                                                        | Resend shows receiving as verified                               | pending |
| Resend webhook             | In Resend, add a webhook for `email.received`, `email.bounced`, `email.failed` and `email.suppressed` to `https://<site>/webhooks/resend`; `npx wrangler secret put RESEND_WEBHOOK_SECRET`                              | `npx wrangler secret list` names it                              | pending |
| Claude API key             | In an organization with 30-day data retention (the model refuses zero retention): `npx wrangler secret put ANTHROPIC_API_KEY`. Alerts come from `alerts@<MAIL_DOMAIN>`                                                  | `npx wrangler secret list` names it                              | pending |
| Access bypass for notices  | Zero Trust, Access: bypass exactly the path `/webhooks/resend`                                                                                                                                                          | A `POST` there with no sign-in answers 400, not the sign-in page | pending |

### The first case (email-case-loop AC-18)

Run in `packages/app`, after every row above is done. "The company" is a second mailbox of yours. Use an invented problem.

1. Apply new migrations and deploy:

   ```sh
   npx wrangler d1 migrations apply DB --remote
   npx wrangler deploy
   ```

2. On the site, add a case. Support email address: the second mailbox. Problem: `My order has not arrived.` Facts: `Order number 1234-5678`. Approve the email.
3. From the second mailbox, reply to that email: `Hello, I am the virtual assistant. I can help with orders and returns. What would you like help with today?` Within about 2 minutes, one automatic reply arrives there, in the same thread, and no alert reaches you.
4. Reply again: `Hi, this is Kim from the support team. I read your message and I am looking at your order myself now. I will write to you tomorrow.` Within about 2 minutes, one alert reaches you.
5. Wait 30 minutes. Nothing more arrives in either mailbox. This prints 2 sent emails, the first one and the answer:

   ```sh
   npx wrangler d1 execute DB --remote --command "SELECT state, count(*) AS emails FROM emails GROUP BY state"
   ```

6. On the case page, tick the box and press "Close and delete". If it was the only case, the first command prints four zeros. The second prints `person` and 1:

   ```sh
   npx wrangler d1 execute DB --remote --command "SELECT (SELECT count(*) FROM cases) AS cases, (SELECT count(*) FROM emails) AS emails, (SELECT count(*) FROM replies) AS replies, (SELECT count(*) FROM questions) AS questions"
   npx wrangler d1 execute DB --remote --command "SELECT result, replies FROM closed_cases"
   ```

7. Record the date and the counts, with no address and no email text, under Live procedure results in `docs/specs/email-case-loop.md`.

## Pending live procedures

Copied from the template: a "done" here was recorded in `sam-bush-projects/ai-bootstrap`, not in this repo, and PR numbers point there.

A spec stays `approved (… pending after merge)` until these are recorded in it. Each needs the setting or the machine named. Run them before starting the next layer, or note here why not.

| Spec                   | Criterion   | Needs                                                                                                                        | State                                               |
| ---------------------- | ----------- | ---------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------- |
| hooks                  | AC-13       | A local session on `main` with the hooks loaded                                                                              | done 2026-12-13                                     |
| mcp                    | AC-6        | A local session with `GITHUB_MCP_PAT` set                                                                                    | done 2026-12-13                                     |
| pr-loop                | AC-8 case 4 | The CI reviewer turned on (row above)                                                                                        | done 2026-12-25 (PRs 96 and 97)                     |
| pr-loop                | AC-9        | The ruleset applied from the file                                                                                            | done 2026-12-13                                     |
| guardrails             | AC-9        | A local sandboxed session (the `claude` VM)                                                                                  | done 2026-12-13 except step 8 (pending)             |
| guardrails             | AC-10       | Secret scanning and push protection on                                                                                       | done 2026-12-13                                     |
| learning-loop          | AC-11       | `retro` label, `gh workflow run retro.yml`                                                                                   | done 2026-12-13                                     |
| learning-loop          | AC-12       | A retro run with the `retro` skill                                                                                           | done 2026-12-13 (`docs/retros/2026-W50.md`, PR #19) |
| setup-check            | AC-7        | `pnpm setup:check` where `gh` is signed in, after merge                                                                      | done 2026-12-13: 5 ok, 0 fail, exit 0               |
| vertical-slices        | AC-12       | `pnpm retro:collect` where `gh` is signed in, after merge                                                                    | failed 2026-12-16 (PR 24 at 441 core lines)         |
| pre-push-review        | AC-10       | A local session on the `claude` VM with the hooks loaded                                                                     | done 2026-12-16                                     |
| agent-commits          | AC-5        | `pnpm retro:collect` after merge, `gh` signed in                                                                             | done 2026-12-16                                     |
| merge-main-before-push | AC-5        | A local session on the `claude` VM with the hooks loaded, after merge                                                        | pending                                             |
| session-per-slice      | AC-7        | Next spec's 2+ slices, each in a new session, after merge                                                                    | pending                                             |
| cross-pr-conflicts     | AC-6        | Two open PRs that conflict, `pr-conflicts` workflow run, after merge                                                         | pending                                             |
| cross-pr-conflicts     | AC-8        | The queue on (row above) and two scratch PRs, after merge                                                                    | pending                                             |
| conflict-autofix       | AC-5        | The `conflict-autofix` rows above, then scratch PRs, after merge                                                             | done 2026-12-23                                     |
| template-sync          | AC-8        | job-alerts' port merged and its `template-sync` label (row above)                                                            | pending                                             |
| model-selection        | AC-5        | One slice built in a local session on Opus, after slice 1 merges                                                             | pending                                             |
| agent-queue            | AC-7        | A green PR the human asked to queue, in a cloud thread; the same for a draft                                                 | done 2026-12-23 (PRs 76, 79 and 82)                 |
| context-budget         | AC-5        | Read `merge-guard.mjs`; an `InstructionsLoaded` hook logs `hooks.md`                                                         | done 2026-12-23 (container hook log, cloud thread)  |
| grill-me               | AC-5        | `/grill-me <idea>` with a real idea in Claude Code in this repo, after merge                                                 | pending                                             |
| grill-me               | AC-9        | In a new session, describe a new idea without naming a skill, after slice 2 merges                                           | pending                                             |
| review-verdicts        | AC-5        | A scratch branch with an unsafe workflow; start at `open-pr` step 7                                                          | done 2026-12-25                                     |
| review-verdicts        | AC-10       | Remove, then restore, the `Reviewer (in session)` line of an open PR                                                         | done 2026-12-25 (PR 96)                             |
| review-verdicts        | AC-13       | CI reviewer on; a human labels `ai-review` a PR that breaks a criterion                                                      | done 2026-12-25 (PR 97)                             |
| refactor-step          | AC-8        | The next slice built with `/implement-spec`, after slice 1 merges                                                            | done 2026-12-25                                     |
| approval-rules         | AC-5        | The next approved spec built in a cloud thread, after merge                                                                  | pending                                             |
| retro-collect-accuracy | AC-5        | `pnpm retro:collect --since 2026-12-13` after merge, `gh` signed in                                                          | done 2026-12-26                                     |
| commit-conventions     | AC-7        | The Require `pr-title` row (above), then a draft PR with a bad title, after merge                                            | done 2026-12-26 (PR 122)                            |
| usage-handoff          | AC-6        | Trusted local Pro or Max session, after merge. `check` is red at 1: restore it                                               | done 2026-12-26                                     |
| retro-collect-week     | AC-5        | `pnpm retro:collect --since 2026-12-21 --until 2026-12-27 --repo sam-bush-projects/ai-bootstrap` after merge, `gh` signed in | done 2026-12-30                                     |
| email-case-loop        | AC-18       | "The first case" above, after slice 16 merges and every App deployment row is done                                           | pending                                             |
| email-case-loop        | AC-19       | After slice 6: `ANTHROPIC_API_KEY=... pnpm --filter app samples`                                                             | pending                                             |
| email-case-loop        | AC-22       | After slice 8: `ANTHROPIC_API_KEY=... pnpm --filter app samples:replies`, then read the replies                              | pending                                             |
