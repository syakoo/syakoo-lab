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

import { execFile } from "node:child_process";
import { appendFileSync } from "node:fs";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

import {
  activeAt,
  latestChecks,
  NEEDS_HUMAN,
  pickReview,
  pickSweepMarkers,
  planSweep,
} from "./plan.mjs";
import { REPORT_LABEL, renderReport, settle, toLabel } from "./report.mjs";

const execFileAsync = promisify(execFile);

/** @returns {Promise<string>} */
async function gh(...args) {
  const { stdout } = await execFileAsync("gh", args, {
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
  });
  return stdout;
}

/**
 * `gh` for reads: retries a GitHub 5xx twice, 5 s then 10 s apart, since one
 * bad gateway would otherwise stop the whole sweep. Writes are not retried: a
 * 5xx may come after the write landed, and retrying `issue create` would open
 * a second report.
 * @returns {Promise<string>}
 */
async function ghRead(...args) {
  for (let attempt = 0; ; attempt++) {
    try {
      return await gh(...args);
    } catch (error) {
      if (attempt === 2 || !/\(HTTP 5\d\d\)/.test(String(error.stderr))) {
        throw error;
      }
      console.error(
        `${String(error.stderr).trim()}; retrying gh ${args.join(" ")}`,
      );
      await sleep(5000 * (attempt + 1));
    }
  }
}

/** Every page of a REST list. @returns {Promise<any[]>} */
async function list(path) {
  return JSON.parse(await ghRead("api", "--paginate", "--slurp", path)).flat();
}

async function comments(repo, n) {
  const all = await list(`repos/${repo}/issues/${n}/comments?per_page=100`);
  return all.map((c) => ({
    id: c.id,
    author: c.user.login,
    body: c.body ?? "",
    createdAt: c.created_at,
  }));
}

const MERGE_STATE_QUERY = `query($owner:String!,$name:String!,$n:Int!){repository(owner:$owner,name:$name){pullRequest(number:$n){mergeStateStatus}}}`;

/** GitHub computes the merge state lazily: the first read after main moves is `UNKNOWN`. */
async function mergeState(repo, n) {
  for (let attempt = 0; ; attempt++) {
    const state = await readMergeState(repo, n);
    if (state !== "UNKNOWN" || attempt === 2) return state;
    await sleep(3000);
  }
}

async function readMergeState(repo, n) {
  const [owner, name] = repo.split("/");
  return JSON.parse(
    await ghRead(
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

/** @returns {Promise<import("./plan.mjs").PullRequest>} */
async function readPullRequest(repo, pr) {
  const n = pr.number;
  const all = await comments(repo, n);
  const checkPages = await list(
    `repos/${repo}/commits/${pr.head.sha}/check-runs?per_page=100`,
  );
  const checks = checkPages.flatMap((page) => page.check_runs);
  const headCommit = JSON.parse(
    await ghRead("api", `repos/${repo}/commits/${pr.head.sha}`),
  );
  const files = await list(`repos/${repo}/pulls/${n}/files?per_page=100`);
  return {
    number: n,
    author: pr.user.login,
    draft: pr.draft,
    isFork: pr.head.repo?.full_name !== repo,
    base: pr.base.ref,
    branch: pr.head.ref,
    headSha: pr.head.sha,
    activeAt: activeAt(pr.created_at, headCommit.commit.committer.date, all),
    labels: pr.labels.map((l) => l.name),
    files: files.map((f) => f.filename),
    mergeState: await mergeState(repo, n),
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

/** GitHub asks API clients to send requests one at a time, so PRs are read in turn. */
async function plan(repo) {
  const prs = [];
  for (const pr of await list(`repos/${repo}/pulls?state=open&per_page=100`)) {
    prs.push(await readPullRequest(repo, pr));
  }
  console.log(JSON.stringify(planSweep(prs, Date.now())));
}

async function ensureLabel(repo, name, color, description) {
  await gh(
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

async function report(repo, dryRun) {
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
    : settle(thePlan.fix, await readFixResults(repo, thePlan.fix, runId));

  const openIssues = await list(`repos/${repo}/issues?state=open&per_page=100`);
  const issues = openIssues.filter(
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

  await ensureLabel(repo, NEEDS_HUMAN, "ededed", "Waiting for the owner");
  for (const n of toLabel(thePlan, outcomes)) {
    await gh(
      "pr",
      "edit",
      String(n),
      "--repo",
      repo,
      "--add-label",
      NEEDS_HUMAN,
    );
  }

  await ensureLabel(repo, REPORT_LABEL, "c5def5", "Weekly sweep report");
  const older = (
    await list(
      `repos/${repo}/issues?state=open&labels=${REPORT_LABEL}&per_page=100`,
    )
  ).map((i) => i.number);
  const date = new Date().toISOString().slice(0, 10);
  const url = (
    await gh(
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
    )
  ).trim();
  console.log(url);
  for (const n of older) {
    await gh(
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

/** Each fixed PR's head and this run's marker, keyed by PR number. */
async function readFixResults(repo, fixes, runId) {
  const results = {};
  for (const f of fixes) {
    const pr = JSON.parse(await ghRead("api", `repos/${repo}/pulls/${f.pr}`));
    const marker =
      pickSweepMarkers(await comments(repo, f.pr)).find(
        (m) => m.run === runId,
      ) ?? null;
    results[f.pr] = { headSha: pr.head.sha, marker };
  }
  return results;
}

async function main() {
  const [command, ...flags] = process.argv.slice(2);
  const repo = process.env.GITHUB_REPOSITORY;
  if (!repo) throw new Error("GITHUB_REPOSITORY is required");
  if (command === "plan") return plan(repo);
  if (command === "report") return report(repo, flags.includes("--dry-run"));
  throw new Error("usage: cli.mjs plan | report [--dry-run]");
}

if (process.argv[1] === fileURLToPath(import.meta.url)) await main();
