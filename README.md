# Get me a person

An app that gets you past an email support bot to a real person.

When a company's support email is answered by a bot, the app does the back-and-forth for you and alerts you when a real person replies. Phone calls come later.

**Status:** building the smallest version, for the maintainer alone, in [`packages/app`](packages/app/AGENTS.md). Nothing is deployed yet ([spec](docs/specs/email-case-loop.md)).

- What we are building, and why: [`docs/briefs/get-me-a-person.md`](docs/briefs/get-me-a-person.md)
- How agents work here: [`AGENTS.md`](AGENTS.md)
- Specs: [`docs/specs/`](docs/specs/README.md)
- Human setup and its state: [`docs/setup.md`](docs/setup.md)
- Harness decisions: [`docs/harness-plan.md`](docs/harness-plan.md)

## Get started

You need Node 26 and pnpm.

```sh
pnpm install
pnpm check
```

## Build a feature

1. Do the open rows in [`docs/setup.md`](docs/setup.md) before the first feature.
2. Start your first feature by describing it. A new idea starts with the `grill-me` interview, unless you say skip, and `write-spec` then drafts the spec from the agreed brief.
3. A human approves the spec. The `implement-spec` skill then builds it, one slice per PR, and a human merges.

A change to a path in [`.github/security-paths.txt`](.github/security-paths.txt) needs a security review before the push. Add a path when a feature brings a new sensitive area.

## Where the harness came from

This repo was copied on 2026-12-27 from the [ai-bootstrap](https://github.com/sam-bush-projects/ai-bootstrap) template at `c8cae8a`. The harness specs, retros and `@ai-bootstrap/*` package names come from there, and old links and PR numbers in them point to that repository.
