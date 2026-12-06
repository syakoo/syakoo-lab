# Enforcement inventory

Routes each standard to its enforcement owner. This is an **index**: rule text lives in the linked artifact, not here (see `single-source-of-truth` rule).

## Owners

| Owner | Enforced by | Fails CI? |
|-------|-------------|-----------|
| **Lint** | `pnpm lint` → `biome.jsonc` | Yes |
| **Architecture** | `pnpm lint` → `scripts/check-architecture.ts` | Yes |
| **Type** | `pnpm type-check` → `tsconfig.json` | Yes |
| **Hook** | local git hook (`.githooks`) | No (commit-time) |
| **Agent** | Claude rules/skills, applied during implementation and review | No |
| **Advisory** | Human review only | No |

## Standards

| Key rule | Owner | Defined in |
|----------|-------|------------|
| kebab-case filenames | Lint | `biome.jsonc` → `useFilenamingConvention` |
| `import type`, no default export, sorted Tailwind classes, etc. | Lint | `biome.jsonc` |
| Conventional commit messages | Hook | `.commitlintrc.json` |
| One commit per slice, subject ends with `(Slice N)`; state kept in git | Agent | `sdf` rule |
| sdf documents location (`docs/changes/<YYYYMMDD>-<slug>/`), pushed branch with no PR until review | Agent | `sdf` rule |
| Code comments: no inverted deps; why only when surprising | Agent | `coding-guide` skill |
| CSS Modules (`*.module.css`), colocated Vitest `*.test.ts` | Agent | `coding-guide` skill |
| Storybook VRT default-on / `skip-vrt` opt-out; UI changes update baselines | Agent | `coding-guide` skill |
| Storybook VRT mismatch on CI (PR comment + artifact; non-blocking) | Advisory | `coding-guide` skill / `.github/workflows/ci.yml` |
| FSD layer direction | Architecture | `project-structure` skill |
| Slice public API (`index.ts` / `index.server.ts` / `index.client.ts`) | Architecture | `project-structure` skill |
| `index.ts` re-exports only | Agent | `project-structure` skill |
| Layer by use-case question; `features/` only when a second widget needs the action | Agent | `project-structure` skill |
| No business logic in `shared/` | Agent | `project-structure` skill |
| Noun's own UI lives in `entities/<noun>/ui` | Agent | `project-structure` skill |
| Component layout, design-system first (`Row`/`Col`/`Text`/`Link` over raw flex) | Agent | `coding-guide` skill |
| Tailwind tokens (no arbitrary colors in `className`) | Advisory | `coding-guide` skill |
| Design review by the AI; owner approval only on escalation | Agent | `sdf-design` skill (Who reviews) + `sdf` rule |
| Fresh-context review against requirements, design, and `coding-guide` (Must fix gate) | Agent | `sdf-implement` skill + `sdf` rule |
| Module depth / design principles | Agent | `coding-guide` skill |
| AI workflow (requirements → design → implement ↔ review → PR) | Agent | `ai-workflow` rule |
| PR body format | Agent | `create-pull-request` skill |
| PR review checklist | Agent | `review-pull-request` skill |
| Batch triage of Renovate PRs (owner-requested, never merges) | Agent | `handle-renovate-prs` skill |
| Codify lessons after trial-and-error | Agent | `continuous-improvement` rule |
| Single source of truth | Agent | `single-source-of-truth` rule |
| Project release / version bump | CI | `semver:*` PR label + `version-bump-on-merge` workflow |
| Weekly sweep selection, `needs-human` labeling, fix caps (never merges) | CI | `scripts/weekly-sweep/plan.mjs` (run by `.github/workflows/weekly-sweep.yml`) |

## Config-only exceptions

| Case | Handled in |
|------|------------|
| Waku file-based routing (default exports, `[id]` / `_root` filenames) and ambient `.d.ts` | `biome.jsonc` overrides (`src/pages/**`, `*.d.ts`) |
| Design-system deep import paths (no slice barrel) | `scripts/check-architecture.ts` (checks `widgets` / `features` / `entities` only) |
