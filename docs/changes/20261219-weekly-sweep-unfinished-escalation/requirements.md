# Weekly sweep: escalate repeated unfinished attempts

- Date: 2026-12-19
- Status: draft

## Why

In the sweep of 2026-12-14 ([run 49289839319](https://github.com/syakoo/syakoo-lab/actions/runs/49289839319)), the fix attempt on #425 (a major Vite toolchain upgrade) used all of its 8 turns and stopped without a marker. Under `20261205-weekly-ai-maintenance` E1 that is `unfinished`, and the PR is retried next week.

A fix too large for one attempt hits the same limit every week. Renovate rebases the PR in between, so the head sha changes and nothing remembers the earlier attempt. The PR sits in "Unfinished" week after week, costing one attempt each time and never reaching the owner as a decision. The need: a PR the sweep cannot finish should reach the owner after a bounded number of tries, without raising the per-attempt budget.

## As-is

| Area | Today |
| --- | --- |
| Outcome of an attempt that stops without a marker | `unfinished` if the head did not move, `pushed-unfinished` if it did (`report.mjs` → `settle`) |
| What is left on the PR | Nothing. Only Claude writes markers, so an attempt that stops early leaves no trace |
| Next week | The PR is a candidate again. Only an `ok` marker on the same kind and head sha stops a retry (`plan.mjs` → "already judged") |
| Budget | `--max-turns 8` per attempt, at most 5 attempts per run (requirements of `20261205-weekly-ai-maintenance`) |

## Goal

An attempt that stops without a marker leaves a record on the PR. When a PR's attempts of one kind end unfinished twice in a row, the sweep stops retrying it and hands it to the owner with `needs-human`, saying why. The per-attempt and per-run budgets do not change.

## Out of scope

- Raising `--max-turns` or the cap of 5 attempts per run.
- Making the fix succeed more often (tool allowlist, prompt). That is a separate change.
- `pushed-unfinished`. It is already reported as "check it", and a push means the attempt got somewhere.
- `overflow`. No attempt ran, so nothing is counted.
- Runs that are cancelled or fail as a whole (E3 of `20261205-weekly-ai-maintenance`). They write no report today, and they still don't.

## Use cases

| ID | Actor | What they get |
| --- | --- | --- |
| UC1 | Weekly sweep | Leaves an `unfinished` record on a PR whose attempt stopped without a marker |
| UC2 | Weekly sweep | Labels a PR `needs-human` when its attempt of one kind ends unfinished for the second time in a row, and says so in the report |
| UC3 | Owner | Removes `needs-human` to hand the PR back; it gets two fresh attempts before it is escalated again |

## Error handling

| ID | Failure | What the owner sees / what is kept |
| --- | --- | --- |
| E1 | Writing the `unfinished` record fails | The report still lists the PR as unfinished, as today. The count for that attempt is lost, so escalation can come one week later; nothing else changes |

## Acceptance examples

1. When an attempt of kind `ci` on PR #N stops without a marker and the head did not move, the PR gets an `unfinished` record for that run and kind.
2. When PR #N's `ci` attempt ends unfinished, and the previous sweep's `ci` attempt on #N also ended unfinished, the PR is labeled `needs-human` in that same run. The report lists it under "Needs human" with a reason that says it stopped unfinished twice.
3. Example 2 also holds when the head sha differs between the two attempts (for example, Renovate rebased in between).
4. When PR #N's `ci` attempt ends unfinished for the first time, or the previous `ci` attempt ended `pushed`, `ok` or `human`, the PR is not labeled. It stays in "Unfinished" and is retried next week, as today.
5. When PR #N's `ci` attempt ends unfinished and the previous unfinished attempt was of kind `review`, the PR is not labeled. Kinds are counted separately.
6. When PR #N was escalated, and the owner removed `needs-human`, the next unfinished attempt does not re-label it. Only a second unfinished attempt after the removal does.
7. When an attempt ends `pushed-unfinished`, no `unfinished` record is written, and the count does not change.
8. When a PR is `overflow` (over the cap), no record is written, and the count does not change.
9. When an attempt ends with Claude's own marker (`pushed`, `ok` or `human`), behavior is as today.

## Decisions and open questions

| Decision | Reason |
| --- | --- |
| Escalate on repeat, not raise the turn limit | Chosen by the owner (2026-12-19). It keeps the agreed budget and still ends the weekly loop |
| Threshold: 2 unfinished in a row | One may be bad luck (a flaky tool, a crash). Two in a row of the same kind means the fix is too big for one attempt |
| Count per PR and kind, ignoring the head sha | Renovate rebases between sweeps, so counting per sha would never reach 2 (#425 is the example) |
| A `pushed`, `ok` or `human` outcome in between breaks the streak | Those mean the attempt finished, so it is no longer "the same failure" |
| Escalate in the run of the second failure, not at the start of the third | The owner hears about it one week sooner, and no third attempt is spent |
| Removing `needs-human` restarts the count | UC5 of `20261205-weekly-ai-maintenance` promises a hand-back, so it must not be undone right away by an old record |

Open questions:

- None for now. Please check the threshold (2) and the separate counts per kind.
