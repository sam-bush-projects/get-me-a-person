---
spec: docs/specs/retro-collect-week.md
---

# retro-collect-week: handoff

## Plan

Reviewed 2026-12-30 by the main session. This repo doesn't build the slices itself: it ports each one from the template once it is merged there, with the `port-template` skill.

- **Slice 1** (AC-1 to AC-3): template #140. `--until` in `scripts/retro-collect.mjs`, the calendar week in `retro.yml`, `retro` step 1, the docs, and the tests in `retro-collect.test.ts` and `retro.test.ts`.
- **Slice 2** (AC-4, AC-5): `reviewRounds()` in `scripts/retro-collect.mjs`, its tests, and the live procedure row in `docs/setup.md`. AC-5's PR numbers are the template's, so its port runs it with `--repo sam-bush-projects/ai-bootstrap`.

## Slices

| #   | State       | Branch                       | PR  |
| --- | ----------- | ---------------------------- | --- |
| 1   | in review   | claude/project-thread-plkv3s |     |
| 2   | not started |                              |     |

## Next session

Start line: `Build slice 2 of docs/specs/retro-collect-week.md`, in a new session from latest main.

Now: branch claude/project-thread-plkv3s, uncommitted none, last `pnpm check` passed, next action port slice 2 once the template has merged it (mark slice 1 merged first). Slice 2 is the last: after its merge, run AC-5 and record it, set the spec to `implemented` there and in the index, then delete this file.

Read: the spec, this file, the template's slice 2 PR, `.claude/skills/port-template/SKILL.md`.

Lessons:

- `AGENTS.md` is a few bytes under its 18000-byte cap. A port that adds a line there must shorten another.
- `fetchData()` has no offline test. On 2026-12-30 slice 1's collector gave this repo's 4 PRs for 2026-12-21 to 2026-12-27, the same as `docs/retros/2026-W52.md`.
