# AI-led development workflow

AI drives implementation; humans focus on quality assurance and final decisions.

## Flow

1. **Human**: Start from an idea (optionally a GitHub Issue as an inbox), then ask Claude to run `sdf-requirements` in a session (local or Claude Code on the web)
2. **Human/AI**: Co-write requirements, then design, in the session (Artifacts for sketches); the human approves the requirements, and the design is reviewed by the AI, with the human approving only when `sdf-design` escalates (`sdf` rule). The work lives on a pushed branch with no PR
3. **AI**: Implement slice by slice, then review in a fresh context against the requirements, the design, and `coding-guide`
4. **AI**: Open the PR (`create-pull-request`); it is reviewed once on open (`review-pull-request`, `.github/workflows/claude-review.yml`)
5. **Human**: Review behavior, Storybook, etc., and leave feedback
6. **AI**: Address review feedback on request (`address-pr-review`)
7. **Human**: Merge. A PR that stalls on machine work is moved along by the weekly sweep

```mermaid
flowchart TD
  A["👤 idea (issue optional)"] --> R["👤🤖 sdf-requirements"]
  R -->|"approve"| D["👤🤖 sdf-design"]
  D -->|"AI review (👤 approve if escalated)"| I["🤖 sdf-implement"]
  I -->|"design deviates"| D
  I --> V["🤖 fresh-context review"]
  V -->|"Must fix"| I
  V -->|"clean"| P["🤖 open PR"]
  P --> E["🤖 review once"]
  E --> F["👤 review + feedback"]
  F --> G["🤖 address review (on request)"]
  G -->|"re-check"| F
  F -->|"OK"| H["👤 merge"]
  H --> J["⚙️ semver:* label → auto bump + GH Release"]
  W["🗓️ weekly sweep"] -.stalled PRs.-> F
  L["💡 continuous-improvement"] -.separate PR.-> A
  N["🔄 Renovate — dependency PRs (separate)"] -.-> W
```

- Do not start design until the owner approves the requirements. Do not implement before the design is `agreed`, by the owner or by the AI review, per the `sdf` rule.
- Do not change beyond the agreed requirements and design.
- Phases, documents, and branch handling: `sdf` rule. Layout: `project-structure` skill. Conventions and design principles (including module depth): `coding-guide` skill. Language: English.
- Every PR to `main` must carry exactly one `semver:major` / `semver:minor` / `semver:patch` label (CI). On merge, Actions bumps `package.json` and publishes the GitHub Release. `renovate[bot]` defaults to patch.

## Weekly sweep

`.github/workflows/weekly-sweep.yml` runs every Monday 09:00 JST. It picks open PRs with no update for a day that wait on machine work, pushes at most one fix to each, labels the ones that need a decision `needs-human`, and opens one report issue (open issues are listed there; starting them is the owner's call). Selection rules and caps live only in `scripts/weekly-sweep/plan.mjs`; design: `docs/changes/20261205-weekly-ai-maintenance/`.

- Nothing merges automatically except Renovate's own automerge. Claude never merges or labels; the sweep's deterministic jobs apply `needs-human`.
- A PR labeled `needs-human` is reported, not touched. Remove the label to hand it back to the next sweep.
- Off switch: `gh workflow disable weekly-sweep.yml`. Check the selection without Claude: `gh workflow run weekly-sweep.yml -f dry_run=true`.

## Release cycle

**Automated.** Feature/fix/chore PRs declare their semver impact with a label; merging to `main`
is the release. Do not open a dedicated release PR for routine bumps. Distinct from Renovate's
dependency-update PRs (no automatic review; patch bump by default; stalled ones go to the weekly sweep). Batch triage: `handle-renovate-prs` skill.

## Subagents

Delegate routine work via the Agent tool. Pass only what the subagent needs.

Delegate only when a step is part of this flow **and** its journey needn't be watched—delegation
just trims context.

| When | Subagent |
|------|----------|
| Review in `sdf-implement` | a fresh-context reviewer (per `sdf-implement`) |
| PR opened / review requested | `review-pull-request` |
| Review feedback | `address-pr-review` |

## Triggers

Mention `@claude` on a PR or PR review (`.github/workflows/claude.yml`). **Only the repository owner can trigger it**; others' mentions are ignored. The exceptions are the automatic review on PR open (`claude-review.yml`, same-repo non-draft non-Renovate PRs, read-only) and the weekly sweep. The mention is the decision to proceed, so write the intent explicitly.

| Comment | Step |
|---------|------|
| `@claude review` on a PR | `review-pull-request` again (the first review runs automatically when the PR opens) |
| `@claude address` on a PR or review | `address-pr-review` |

New work runs in a Claude Code session (e.g. "implement the 20261030-foo spec"), not from a mention.
