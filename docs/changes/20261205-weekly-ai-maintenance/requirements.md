# Weekly AI maintenance

- Date: 2026-12-05
- Status: draft

## Why

The event-driven automation from `20261113-ai-maintainer` costs too much for what it delivers. Over about 1.7 days (2026-12-03 to 2026-12-05) the maintainer ran 100 times, and every push started a loop: review, triage fix, CI, review again. Claude usage (subscription) is the real cost; Actions minutes are free because the repository is public, but the run count is noise.

The site is mostly maintenance. New features are better started by the owner in a local or cloud session. The need is narrower: PRs that stall on machine work (red CI, `must` findings, outdated branch, Renovate) should get moved along without the owner, at a bounded and predictable cost.

## As-is

| Area | Today |
| --- | --- |
| Review | `claude-review.yml` on `opened`, `ready_for_review`, and `synchronize`; also reviews Renovate PRs |
| Maintainer | `maintainer.yml`: every 30 minutes and after CI or review; `scripts/maintainer/decide.mjs` decides wait / review / triage / `needs-human` / merge; triage runs Claude with `--max-turns 40` |
| Mentions | `@claude implement`, `@claude review`, `@claude address` (`claude.yml`) |
| sdf | Draft PR opened when `sdf-requirements` starts (`sdf` rule, `create-pull-request`) |
| Release | `semver:*` label + `version-bump-on-merge.yml` |

## Goal

Claude runs at a fixed, bounded rhythm instead of on every event. Once a week it moves stalled PRs forward with one mechanical fix each and reports what needs the owner. Everything else is started by the owner.

## Out of scope

- Starting work on issues (the owner decides; the report only lists them).
- New feature development by automation (`@claude implement` is removed).
- Merging. Claude never merges; the owner merges, and Renovate's own automerge stays as configured.
- Changing CI checks, the review aspects, or the semver release flow.
- Actions minutes as a quality: the repository is public, so standard runners are free.

## Use cases

| ID | Actor | What they get |
| --- | --- | --- |
| UC1 | Owner | Opens a PR (or marks one ready); it gets exactly one automatic review |
| UC2 | Weekly sweep | Finds open PRs with no update for 1 day that wait on machine work, fixes each once, pushes |
| UC3 | Weekly sweep | Labels PRs that need a human decision `needs-human` and leaves them untouched |
| UC4 | Owner | Reads one weekly report issue: what was fixed, what needs them, open issues |
| UC5 | Owner | Removes `needs-human` to hand a PR back to the next sweep |
| UC6 | Owner | Asks for another review or a fix on demand with `@claude review` / `@claude address` |
| UC7 | Owner | Works on a feature on a branch without a PR; automation ignores it until a PR is opened |

## Error handling

| ID | Failure | What the owner sees / what is kept |
| --- | --- | --- |
| E1 | The sweep hits its turn or time limit | The report says which PRs were not handled; they are picked up next week. No partial push is left unexplained |
| E2 | A fix does not make CI green | The push stays; the PR is listed in the report. No retry until next week |
| E3 | The sweep itself fails (auth, API) | The workflow run is red; no report issue. Next week runs normally |

## Acceptance examples

1. When a non-draft PR is opened, one Claude review runs.
2. When commits are pushed to a PR that was already reviewed, no Claude review runs.
3. When Renovate opens a PR, no Claude review runs on open; it is handled by the weekly sweep if it stalls.
4. When the sweep runs and a PR has red CI and no update for over 1 day, Claude pushes at most one fix to it.
5. When the sweep runs and a PR was updated less than 1 day ago, it is not touched.
6. When the sweep runs and a PR is labeled `needs-human`, it is not touched and is listed in the report.
7. When the sweep finds a PR whose blocker needs a human decision, it adds `needs-human` and lists the reason in the report.
8. When the owner removes `needs-human`, the next sweep treats the PR as a normal candidate.
9. When the sweep runs, it never merges a PR.
10. When the sweep runs, it creates one report issue listing fixed PRs, `needs-human` PRs, unhandled PRs, and open issues.
11. When the sweep runs with more candidates than its per-run cap, the extra PRs are listed as unhandled and wait for next week.
12. When a branch has no open PR, no automation acts on it.
13. Between sweeps, no scheduled Claude run happens (no 30-minute cron).

## Decisions

| Decision | Reason |
| --- | --- |
| Weekly cron instead of event-driven gate | Bounded cost; the site is maintenance-heavy, so a weekly rhythm is enough |
| Stalled = no update for 1 day | Avoids touching PRs the owner is actively working on |
| One push per PR per week, no retry | Breaks the fix → CI → review loop |
| Review once (`opened` / `ready_for_review`) | Keeps a quality guard without re-reviewing every push |
| `needs-human` owned by the weekly sweep; owner removes it to hand back | A visible, reversible signal; reverses the old "Claude never labels" rule |
| No Draft PRs; a pushed branch keeps state | Features are done in sessions; a Draft PR only invited automation |
| Issues: report only | Starting work is the owner's call |
| Run as a GitHub Actions workflow in git | Transparent and reviewable, unlike a cloud scheduled task |
| Remove `maintainer.yml`, `decide.mjs`, `@claude implement` | Replaced by the sweep and by sessions |

## Open questions

- Day and time of the sweep (default: Monday 00:00 UTC = 09:00 JST).
- Per-run cap on PRs (default: 5) and `--max-turns` (default: 40, total).
- Renovate review: default is no review on open (example 3). Alternative: review Renovate majors only.
