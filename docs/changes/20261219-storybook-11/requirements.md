# Storybook 11 and story tests on the Vitest addon

- Date: 2026-12-19
- Status: draft

## Why

Renovate's #418 raises Storybook from 10.6 to 11.0, and `storybook-test` fails on it: `previewConfig.getFieldValue is not a function`. Storybook 11 ended support for `@storybook/test-runner`, which will get no more releases. Our story tests (accessibility and VRT) are built on it, so staying on Storybook 10 means freezing the whole Storybook toolchain, and every later update makes the gap wider.

The need is not "Storybook 11" for itself. It is to keep the story-level quality checks we rely on, accessibility and VRT, on a toolchain that is still supported, so Storybook can keep taking updates.

## As-is

| Area | Today |
| --- | --- |
| Runner | `@storybook/test-runner` 0.26 (Jest + Playwright) against a built, served Storybook (`storybook:test`, `storybook:test:ci`) |
| Accessibility | `axe-playwright` on `#storybook-root` of every story; a `critical` violation fails the job, also on CI |
| VRT | `jest-image-snapshot`, 0-pixel threshold, PNGs in `__snapshots__/vrt/` (71 baselines from 52 story files). Default-on; `tags: ["skip-vrt"]` opts out |
| VRT on CI | Advisory: a mismatch keeps the job green, writes `__report__/*.json`, uploads the `vrt-diff-<run_id>` artifact, and a PR comment lists the stories. Local runs stay strict |
| Determinism guards | Fixed random seed, per-story viewport (default 1280×720), reduced motion and no animations, wait for the story to settle, fail on a blank story, wait for images, iframes and the primary web fonts, a local dummy for the Google favicon service |
| Environment | Baselines and CI both render in the pinned Playwright Linux image (`scripts/vrt-image.sh`); a guard step fails CI when `ci.yml` and the installed Playwright disagree |
| Update paths | `storybook:test:vrt:update` (macOS, Docker), `storybook:test:vrt:update:ci` (Linux agents) |
| Other users of the script names | The weekly sweep's allowlist (`storybook:build`, `storybook:test:ci`, `storybook:test:vrt:update:ci`); `coding-guide` → Storybook VRT |
| Cost | The `storybook-test` job takes about 2 minutes (the test step about 50 seconds) |
| Unit tests | `vitest` 4 with jsdom (`pnpm test`); not part of Storybook |

`@storybook/addon-vitest` 11 works with `vitest` 4 and `vite` 7, so this change does not depend on the Vite 8 upgrade (#425), which waits for Waku 1.0.

## Goal

Storybook is on 11, and story tests run on a supported runner (the Vitest addon). For the owner, the checks keep their meaning: the same stories are checked, an accessibility violation of the same severity fails CI, VRT is still default-on with the same opt-out, still strict locally and advisory on CI with the same report, and baselines still come from the pinned Linux image. Anything that has to change in what the owner sees is listed below as a decision.

## Out of scope

- Raising the accessibility bar (failing on `serious` as well as `critical`). A separate change, if wanted.
- Vite 8, Vitest 5 and Waku 1.0 (#425).
- Changing what the stories show. Baselines are re-captured because the screenshot pipeline changes, not because the UI changes.
- Interaction tests (`play` functions) as a new practice. They run if a story has one, but writing them is not part of this.
- Storybook's own UI features (the test panel in the Storybook app). Nice to have, not required.
- Speed beyond the limit in Qualities.

## Use cases

| ID | Actor | What they get |
| --- | --- | --- |
| UC1 | Owner / Claude | Runs the story tests locally with one command; a VRT mismatch or an accessibility violation fails it |
| UC2 | CI | Runs the story tests on every PR; an accessibility violation fails the job, a VRT mismatch does not but is reported |
| UC3 | Owner | Reads the VRT report on a PR: a comment listing the mismatched stories, and the diff images as an artifact |
| UC4 | Owner / Claude | Re-captures baselines on macOS through Docker, or on a Linux agent without Docker, with the same commands as today |
| UC5 | Story author | Opts a story out of VRT with `tags: ["skip-vrt"]`, and keeps it in the accessibility check |
| UC6 | Renovate / owner | After a Playwright bump, CI says that the image and the baselines must be updated, as today |

## Error handling

| ID | Failure | What the owner sees / what is kept |
| --- | --- | --- |
| E1 | A story does not settle, renders nothing, or a primary font does not load | The test for that story fails with a message that names the story and says to fix it or use `skip-vrt`, as today. No baseline is written for it |
| E2 | A story tries to reach the network | It does not leave the machine (the favicon dummy stays); a story that depends on the network fails rather than capturing a flaky image |
| E3 | The Playwright image and `ci.yml` disagree | CI fails at the guard with the same instruction as today |

## Acceptance examples

1. When `storybook-test` runs on a PR, and a story has a `critical` accessibility violation, the job fails.
2. When `storybook-test` runs on a PR, and a story has only a `serious` (not `critical`) violation, the job does not fail because of it.
3. When `storybook-test` runs on a PR, and a story's screenshot differs from its baseline by 1 pixel, the job stays green. The PR comment lists that story, and the diff images are uploaded as `vrt-diff-<run_id>`.
4. When the story tests run locally, and a screenshot differs by 1 pixel, the command fails.
5. When a story has `tags: ["skip-vrt"]`, no screenshot is taken or compared for it, and its accessibility check still runs.
6. When a story without `skip-vrt` renders nothing, the test fails with a message that names the story. No blank baseline is written.
7. When the baselines are re-captured twice in a row with no code change, in the pinned image, the PNGs are byte-identical, or at least 0 pixels differ.
8. When a story uses a viewport global (for example a mobile viewport), its screenshot has that viewport's size; other stories are 1280×720.
9. When `storybook:test:vrt:update` runs on macOS, the baselines are written from the pinned Linux image, not from the host browser.
10. When the migration PR is opened, every story that had a baseline before still has one (71 → 71, unless a story is removed on purpose and the PR says so), and none of them is blank.
11. When the migration PR is opened, `pnpm test` (unit tests) runs exactly as before: the same files and the same results.
12. When Playwright is bumped and `ci.yml` is not, CI fails at the image guard.
13. When the weekly sweep fixes a PR, the story-test commands in its allowlist still exist and do what their names say.

## Qualities

| Quality | Promise |
| --- | --- |
| Cost | The `storybook-test` job stays within 4 minutes on a PR (about 2 today) |
| Determinism | Example 7: re-capturing without a change gives 0 differing pixels |

## Decisions and open questions

| Decision | Reason |
| --- | --- |
| Migrate now instead of holding Storybook at 10 | Chosen by the owner (2026-12-19). test-runner has no future, and the gap only grows |
| Keep the meaning of every check (examples 1–6, 8, 12) | The migration replaces the runner, not the quality bar |
| All baselines are re-captured once in the migration PR | The screenshot pipeline changes, so pixel differences are expected even with no UI change. The owner reviews them in that PR |

Open questions (with a proposed default):

1. **Script names.** Keep `storybook:test`, `storybook:test:ci`, `storybook:test:vrt:update` and `storybook:test:vrt:update:ci` with the same meaning, so the weekly sweep, CI and `coding-guide` keep working. *Default: keep them.*
2. **Run against the built Storybook, or in Vitest's browser mode from source.** This is a design choice, but it changes one thing the owner sees: today a story test checks what `storybook build` produced. *Default: let design choose; whichever it picks, CI still builds Storybook, so a broken build still fails.*
3. **Reviewing the re-captured baselines.** 71 images change at once. *Default: the PR comment lists them, and the owner looks at the diff artifact. No per-image approval step.*
4. **The cost limit (4 minutes).** *Default: OK.*
