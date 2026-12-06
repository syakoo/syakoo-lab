---
name: create-pull-request
description: >-
  Open the pull request when an sdf piece of work has a clean review: push the
  branch, write the body, attach one semver label. Use when creating a pull
  request, pushing for review, or completing an sdf implementation.
---

# Create pull request

Work in progress lives on a pushed branch with no PR (see the `sdf` rule). The PR is opened once, ready for review, when `sdf-implement` has a clean review. Opening it starts the automatic review and makes it visible to the weekly sweep. Never open a second PR for the same work.

## Open

1. Confirm the fresh-context review has no **Must fix** left.
2. Push the branch: `git push -u origin HEAD`.
3. `gh pr create` (not `--draft`) with the title and the body in the format below (`--body-file -`).
4. Attach exactly one `semver:*` label (CI requires it): `semver:major` = breaking, `semver:minor` = feature, `semver:patch` = fix/docs/chore.

## Title

One short line that states intent. No prefix required.

## Body format

````markdown
## Problem

(What this PR solves. Link `docs/changes/<YYYYMMDD>-<slug>/requirements.md`. Include `Closes #XX` when an issue exists.)

## Solution

(Approach and main changes as bullets. Link `design.md`.)

## Deviations from the design

(Every deviation, including the small ones. "None" if there are none.)

## Acceptance examples

(The result for each acceptance example from the requirements.)

## Impact and risks

(State "None" if there are none.)
````

## Rules

- **Problem**, **Solution**, **Acceptance examples**, and **Impact and risks** are required, even when the answer is "None".
- Under **Impact and risks**, list review **Needs clarification** items left unresolved, each with a short reason (also Tailwind tokens, missing tests, Storybook when intentional).
- Do not guess intent—ask a human when unclear.
