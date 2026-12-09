#!/usr/bin/env node
/**
 * The weekly sweep's only I/O: reads PRs through `gh`, writes labels and the
 * report issue. Rules live in `plan.mjs` and `report.mjs`.
 *
 * Usage:
 *   node scripts/weekly-sweep/cli.mjs plan            prints the plan as JSON
 *   node scripts/weekly-sweep/cli.mjs report [--dry-run]
 * Env: GH_TOKEN, GITHUB_REPOSITORY;
 *      for `report`: PLAN (the JSON from `plan`), RUN_ID, RUN_URL,
 *      GITHUB_STEP_SUMMARY (optional; the report body is also written there)
 *
 * Design: docs/changes/20261205-weekly-ai-maintenance/design.md
 */

import { execFileSync } from "node:child_process";
import { appendFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import {
  activeAt,
  latestChecks,
  NEEDS_HUMAN,
  pickReview,
  pickSweepMarkers,
  planSweep,
} from "./plan.mjs";
import { REPORT_LABEL, renderReport, settle, toLabel } from "./report.mjs";

function sleep(ms) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

/** @returns {string} */
function gh(...args) {
  return execFileSync("gh", args, {
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
  });
}

/**
 * `gh` for reads: retries a GitHub 5xx twice, 5 s then 10 s apart, since one
 * bad gateway would otherwise stop the whole sweep. Writes are not retried: a
 * 5xx may come after the write landed, and a retry would duplicate it.
 * @returns {string}
 */
function ghRead(...args) {
  for (let attempt = 0; ; attempt++) {
    try {
      return gh(...args);
    } catch (error) {
      if (attempt === 2 || !/\(HTTP 5\d\d\)/.test(String(error.stderr))) {
        throw error;
      }
      sleep(5000 * (attempt + 1));
    }
  }
}

/** Every page of a REST list. @returns {any[]} */
function list(path) {
  return JSON.parse(ghRead("api", "--paginate", "--slurp", path)).flat();
}

function comments(repo, n) {
  return list(`repos/${repo}/issues/${n}/comments?per_page=100`).map((c) => ({
    id: c.id,
    author: c.user.login,
    body: c.body ?? "",
    createdAt: c.created_at,
  }));
}

const MERGE_STATE_QUERY = `query($owner:String!,$name:String!,$n:Int!){repository(owner:$owner,name:$name){pullRequest(number:$n){mergeStateStatus}}}`;

/** GitHub computes the merge state lazily: the first read after main moves is `UNKNOWN`. */
function mergeState(repo, n) {
  for (let attempt = 0; ; attempt++) {
    const state = readMergeState(repo, n);
    if (state !== "UNKNOWN" || attempt === 2) return state;
    sleep(3000);
  }
}

function readMergeState(repo, n) {
  const [owner, name] = repo.split("/");
  return JSON.parse(
    ghRead(
      "api",
      "graphql",
      "-f",
      `query=${MERGE_STATE_QUERY}`,
      "-F",
      `owner=${owner}`,
      "-F",
      `name=${name}`,
      "-F",
      `n=${n}`,
    ),
  ).data.repository.pullRequest.mergeStateStatus;
}

/** @returns {import("./plan.mjs").PullRequest} */
function readPullRequest(repo, pr) {
  const n = pr.number;
  const all = comments(repo, n);
  const checks = list(
    `repos/${repo}/commits/${pr.head.sha}/check-runs?per_page=100`,
  ).flatMap((page) => page.check_runs);
  return {
    number: n,
    author: pr.user.login,
    draft: pr.draft,
    isFork: pr.head.repo?.full_name !== repo,
    base: pr.base.ref,
    branch: pr.head.ref,
    headSha: pr.head.sha,
    activeAt: activeAt(
      pr.created_at,
      JSON.parse(ghRead("api", `repos/${repo}/commits/${pr.head.sha}`)).commit
        .committer.date,
      all,
    ),
    labels: pr.labels.map((l) => l.name),
    files: list(`repos/${repo}/pulls/${n}/files?per_page=100`).map(
      (f) => f.filename,
    ),
    mergeState: mergeState(repo, n),
    checks: latestChecks(
      checks.map((c) => ({
        id: c.id,
        name: c.name,
        status: c.status,
        conclusion: c.conclusion,
      })),
    ),
    review: pickReview(all),
    sweepMarkers: pickSweepMarkers(all),
  };
}

function plan(repo) {
  const prs = list(`repos/${repo}/pulls?state=open&per_page=100`).map((pr) =>
    readPullRequest(repo, pr),
  );
  console.log(JSON.stringify(planSweep(prs, Date.now())));
}

function ensureLabel(repo, name, color, description) {
  gh(
    "label",
    "create",
    name,
    "--repo",
    repo,
    "--color",
    color,
    "--description",
    description,
    "--force",
  );
}

function report(repo, dryRun) {
  const runId = process.env.RUN_ID ?? "";
  const runUrl = process.env.RUN_URL ?? "";
  /** @type {import("./plan.mjs").Plan} */
  const thePlan = JSON.parse(process.env.PLAN ?? "");

  const outcomes = dryRun
    ? thePlan.fix.map((f) => ({
        pr: f.pr,
        kind: f.kind,
        outcome: /** @type {const} */ ("planned"),
        reason: f.reason,
      }))
    : settle(
        thePlan.fix,
        Object.fromEntries(
          thePlan.fix.map((f) => {
            const pr = JSON.parse(ghRead("api", `repos/${repo}/pulls/${f.pr}`));
            const marker =
              pickSweepMarkers(comments(repo, f.pr)).find(
                (m) => m.run === runId,
              ) ?? null;
            return [f.pr, { headSha: pr.head.sha, marker }];
          }),
        ),
      );

  const issues = list(`repos/${repo}/issues?state=open&per_page=100`).filter(
    (i) => !i.pull_request && !i.labels.some((l) => l.name === REPORT_LABEL),
  );
  const body = renderReport(
    thePlan,
    outcomes,
    issues.map((i) => ({ number: i.number, title: i.title })),
    runUrl,
  );
  if (process.env.GITHUB_STEP_SUMMARY)
    appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${body}\n`);
  if (dryRun) {
    console.log(body);
    return;
  }

  ensureLabel(repo, NEEDS_HUMAN, "ededed", "Waiting for the owner");
  for (const n of toLabel(thePlan, outcomes)) {
    gh("pr", "edit", String(n), "--repo", repo, "--add-label", NEEDS_HUMAN);
  }

  ensureLabel(repo, REPORT_LABEL, "c5def5", "Weekly sweep report");
  const older = list(
    `repos/${repo}/issues?state=open&labels=${REPORT_LABEL}&per_page=100`,
  ).map((i) => i.number);
  const date = new Date().toISOString().slice(0, 10);
  const url = gh(
    "issue",
    "create",
    "--repo",
    repo,
    "--title",
    `Weekly sweep ${date}`,
    "--label",
    REPORT_LABEL,
    "--body",
    body,
  ).trim();
  console.log(url);
  for (const n of older) {
    gh(
      "issue",
      "close",
      String(n),
      "--repo",
      repo,
      "--comment",
      `Superseded by ${url}`,
    );
  }
}

function main() {
  const [command, ...flags] = process.argv.slice(2);
  const repo = process.env.GITHUB_REPOSITORY;
  if (!repo) throw new Error("GITHUB_REPOSITORY is required");
  if (command === "plan") return plan(repo);
  if (command === "report") return report(repo, flags.includes("--dry-run"));
  throw new Error("usage: cli.mjs plan | report [--dry-run]");
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main();
