# sdf workflow

Feature work runs through `sdf-requirements` → `sdf-design` → `sdf-implement`. Those skills defer to the project for the decisions below ("the project wins").

## Documents

- Location: `docs/changes/<YYYYMMDD>-<slug>/` (`requirements.md`, `design.md`, `sketch/`). `<YYYYMMDD>` is the day the work began.
- One folder per piece of work. A change that resembles an earlier one gets a new folder; do not edit the old one.
- Kept after merge, with status `implemented`. The code is the source of truth for current behavior.
- Language: English.

## State lives in git

Sessions may run anywhere (local or Claude Code on the web), so progress must be recoverable from the pushed branch alone. There is no PR until the work is ready for review: a branch without a PR is outside all automation.

- When `sdf-requirements` starts, cut `claude/<slug>` from `origin/main`, commit the draft (`status: draft`), and push. Do not open a PR.
- Commit and push each document when it changes status (`draft` → `agreed`).
- The owner reviews `requirements.md` in the session (or on the pushed branch) and approves it there (`status: agreed`).
- `design.md` is reviewed by the AI per `sdf-design` → Who reviews. If no condition there calls for the owner, Claude marks it `agreed` (outcome `AI only`), pushes, and goes on to `sdf-implement`. Otherwise the owner reviews it and approves it in the session.
- Never commit to `main`. Never use `--no-verify`; if a hook times out, raise the shell timeout and retry.
- Commit subjects follow Conventional Commits (`.commitlintrc.json`) and end with the slice number, e.g. `feat(writing): add reading time (Slice 2)`.

## Issues

Optional. Use one as an inbox for an idea; there is no template. The PR number is the index. If an issue exists, the PR says `Closes #n`.

## Phases

| Phase | Who | Stops for |
|-------|-----|-----------|
| Requirements | Owner and Claude in a session | Owner approval before design |
| Design | Claude in a session, with the owner on the forks | Owner approval only when `sdf-design` → Who reviews escalates; otherwise the AI review |
| Implement | Claude in a session | Only a design or requirements deviation, per `sdf-implement` |

## Implement

- Checks before each slice commit: `pnpm lint`, `pnpm type-check`, `pnpm test`; UI changes also follow `coding-guide` → Storybook VRT.
- Code comments follow `coding-guide` → Comments (the project rule wins); do not add `// STEP:` markers.
- The fresh-context review (Part 2) reads `coding-guide` and `project-structure` and checks the diff against them, on top of the default aspects.
- When the review is clean, open the PR with `create-pull-request` (a ready PR, not a draft).
