# Template sync

Which pull requests merged into the template are in this repo (spec: `docs/specs/template-sync.md`). `pnpm template:sync` lists the ones with no row, and a daily workflow opens a `template-sync` issue for each.

Copied at template commit `c8cae8a`. Everything merged before the `Since:` date is in the copy.

Upstream: sam-bush-projects/ai-bootstrap
Since: 2026-12-27

| Template PR | Status  | Port | Notes                                                                                                                                                                                                                                                                     |
| ----------- | ------- | ---- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| #130        | ported  |      | In the template when this repo was copied.                                                                                                                                                                                                                                |
| #131        | skipped |      | Spec for a test that runs only in the template. The spec says it isn't ported to the other repos.                                                                                                                                                                         |
| #132        | skipped |      | Pilot of the test from #131, which runs only in the template.                                                                                                                                                                                                             |
| #133        | adapted | #3   | Kept this repo's own README test for AC-4. The rest is as in the template.                                                                                                                                                                                                |
| #134        | skipped |      | More of the test from #131, which runs only in the template.                                                                                                                                                                                                              |
| #135        | ported  | #4   | Follow-up to #133. The parser file is the same as in the template.                                                                                                                                                                                                        |
| #136        | skipped |      | More of the test from #131, which runs only in the template.                                                                                                                                                                                                              |
| #138        | adapted | #11  | The skills, the PR rule, `docs/testing.md`, `docs/specs/`, `docs/setup.md` (with `--no-use`, or `nvm.sh` stops before the install). Left out: the template's retro, handoff edit, prompt and README steps, and the `retro-collect-week` spec, which comes with its build. |
| #140        | adapted | #14  | The code, workflow, skill and tests are the same as in the template. Its spec came first, in #13, with a note that its numbers are the template's. This repo has its own handoff.                                                                                         |
| #141        | adapted | #17  | The code, tests, fixture and `docs/specs/learning-loop.md` are the same as in the template. AC-5's row in `docs/setup.md` has `--repo`, because its PR numbers are the template's. This repo has its own handoff.                                                         |
| #145        | adapted | #20  | The live check ran here too, with `--repo`. The spec, index, `docs/setup.md` and `packages/harness/AGENTS.md` changes are the same, plus this repo's own lesson on the `AGENTS.md` cap. Left out: the note for Portfolio in the template's `template-sync` handoff.       |
| #147        | adapted |      | The prompt rule, its test and the spec text for `conflict-autofix`. Left out: the Node 26 command, already fixed here in #11, and the `cross-pr-conflicts` handoff edit, because this repo's handoff never listed the newline gap.                                        |
