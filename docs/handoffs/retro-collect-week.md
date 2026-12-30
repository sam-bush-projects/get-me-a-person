---
spec: docs/specs/retro-collect-week.md
---

# retro-collect-week: handoff

## Plan

Reviewed 2026-12-30 by the main session. This repo doesn't build the slices itself: it ports each one from the template once it is merged there, with the `port-template` skill.

- **Slice 1** (AC-1 to AC-3): template #140. `--until` in `scripts/retro-collect.mjs`, the calendar week in `retro.yml`, `retro` step 1, the docs, and the tests in `retro-collect.test.ts` and `retro.test.ts`.
- **Slice 2** (AC-4, AC-5): `reviewRounds()` in `scripts/retro-collect.mjs`, its tests, and the live procedure row in `docs/setup.md`. AC-5's PR numbers are the template's, so its port runs it with `--repo sam-bush-projects/ai-bootstrap`.

## Slices

| #   | State     | Branch                       | PR  |
| --- | --------- | ---------------------------- | --- |
| 1   | merged    | claude/project-thread-plkv3s | #14 |
| 2   | in review | claude/project-thread-ihk8e0 |     |

## Next session

Start line: `Record AC-5 of docs/specs/retro-collect-week.md and close the spec`, in a new session from latest main, once slice 2's PR is merged.

Now: branch claude/project-thread-ihk8e0, uncommitted none, last `pnpm check` passed, next action once slice 2's PR is merged: mark slice 2 merged, run AC-5 and record it in the spec, set the spec to `implemented` there and in the index, mark the `docs/setup.md` row done, move any lessons out of this file, then delete it.

Read: the spec, this file, the AC-5 row in `docs/setup.md`.

Lessons:

- `AGENTS.md` is a few bytes under its 18000-byte cap. A port that adds a line there must shorten another.
- `fetchData()` has no offline test. On 2026-12-30 slice 1's collector gave this repo's 4 PRs for 2026-12-21 to 2026-12-27, the same as `docs/retros/2026-W52.md`.
