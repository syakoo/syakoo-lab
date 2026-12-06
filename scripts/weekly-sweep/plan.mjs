/**
 * The weekly sweep's selection: which open PRs Claude fixes this week, which
 * need the owner, and which only appear in the report.
 *
 * Pure: no I/O, no LLM. Every selection rule and cap lives here and nowhere
 * else (see the `single-source-of-truth` rule); `cli.mjs` does the `gh` calls.
 *
 * Design: docs/changes/20261205-weekly-ai-maintenance/design.md
 */

const OWNER = "syakoo";
const RENOVATE = "renovate[bot]";
const TRUSTED_AUTHORS = [OWNER, "claude[bot]", "github-actions[bot]"];
export const NEEDS_HUMAN = "needs-human";
const FIX_CAP = 5;
const STALL_MS = 24 * 60 * 60 * 1000;

/** External previews and the review itself neither block nor fail. */
const IGNORED_CHECK_PREFIXES = ["Cloudflare Pages", "Claude Review"];
const SEMVER_CHECK = "semver-label";
const FAILED_CONCLUSIONS = new Set([
  "failure",
  "cancelled",
  "timed_out",
  "startup_failure",
  "action_required",
]);
const PROTECTED_DIRS = [".github/", ".claude/", ".githooks/"];
const MERGEABLE_STATES = new Set(["CLEAN", "HAS_HOOKS"]);

/**
 * @typedef {{ id?: number, author: string, body: string, createdAt: string }} Comment
 * @typedef {{ id?: number, name: string, status: string, conclusion: string | null }} Check
 * @typedef {{ id?: number, must: number, malformed?: boolean, createdAt: string }} Review
 * @typedef {{ run: string, kind: string, sha: string, verdict: string, createdAt: string, reason: string }} SweepMarker
 *
 * @typedef {object} PullRequest
 * @property {number} number
 * @property {string} author REST login (`renovate[bot]`, not `renovate`)
 * @property {boolean} draft
 * @property {boolean} isFork
 * @property {string} base
 * @property {string} branch
 * @property {string} headSha
 * @property {string} activeAt ISO time of the last trusted activity (`activeAt`)
 * @property {string[]} labels
 * @property {string[]} files
 * @property {string} mergeState GraphQL `mergeStateStatus`
 * @property {Check[]} checks latest run per name (`latestChecks`)
 * @property {Review | null} review newest trusted review, whatever its sha
 * @property {SweepMarker[]} sweepMarkers
 *
 * @typedef {{ pr: number, kind: "ci" | "review" | "update", branch: string, sha: string, reason: string, reviewId?: number }} FixEntry
 *   `reviewId`: for `review`, the trusted review comment the fix job hands to Claude
 * @typedef {"needs-human" | "active" | "waiting" | "ready" | "overflow" | "no-change" | "skipped"} ReportStatus
 * @typedef {{ fix: FixEntry[], human: { pr: number, reason: string }[], report: { pr: number, status: ReportStatus, reason: string }[] }} Plan
 */

/** @returns {boolean} */
function isTrusted(author) {
  return TRUSTED_AUTHORS.includes(author);
}

/**
 * Parse `<!-- name key=value ... -->` from the first line only, so a quoted
 * marker further down a comment never counts.
 * @param {string} body
 * @param {string} name
 * @returns {Record<string, string> | null}
 */
export function parseMarker(body, name) {
  const firstLine = String(body).split("\n", 1)[0].trim();
  const m = firstLine.match(/^<!--\s*([\w:-]+)((?:\s+[\w-]+=\S+)*)\s*-->$/);
  if (!m || m[1] !== name) return null;
  /** @type {Record<string, string>} */
  const attrs = {};
  for (const pair of m[2].trim().split(/\s+/).filter(Boolean)) {
    const i = pair.indexOf("=");
    attrs[pair.slice(0, i)] = pair.slice(i + 1);
  }
  return attrs;
}

/** @param {Comment[]} comments */
function newestFirst(comments) {
  return [...comments].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

/**
 * When the PR last moved by our hand: opened, pushed to, or commented on by a
 * trusted author. Anyone else's comment bumps GitHub's `updated_at`, so it must
 * not keep a PR "active".
 * @param {string} openedAt
 * @param {string} headCommittedAt
 * @param {Comment[]} comments
 * @returns {string} ISO time
 */
export function activeAt(openedAt, headCommittedAt, comments) {
  const times = [
    openedAt,
    headCommittedAt,
    ...comments.filter((c) => isTrusted(c.author)).map((c) => c.createdAt),
  ].map((t) => Date.parse(t));
  return new Date(Math.max(...times)).toISOString();
}

/**
 * The newest trusted `review-pr` comment, whatever sha it covers: the review
 * runs once, so later pushes must not hide its findings.
 * @param {Comment[]} comments
 * @returns {Review | null}
 */
export function pickReview(comments) {
  const c = newestFirst(comments).find(
    (x) => isTrusted(x.author) && parseMarker(x.body, "review-pr") !== null,
  );
  if (!c) return null;
  const row = c.body.match(/^\|\s*must\s*\|\s*(\d+)\s*\|/m);
  // The review is LLM-written: a missing table must not read as "clean", and a
  // table that says 0 while the list has a `must` line must not either.
  const listed = (c.body.match(/^\s*\d+\.\s*\*\*\[must\b/gm) ?? []).length;
  const base = {
    ...(c.id === undefined ? {} : { id: c.id }),
    createdAt: c.createdAt,
  };
  if (!row) return { must: listed, malformed: true, ...base };
  return { must: Math.max(Number(row[1]), listed), ...base };
}

/**
 * Trusted `weekly-sweep` markers, newest first.
 * @param {Comment[]} comments
 * @returns {SweepMarker[]}
 */
export function pickSweepMarkers(comments) {
  /** @type {SweepMarker[]} */
  const markers = [];
  for (const c of newestFirst(comments)) {
    if (!isTrusted(c.author)) continue;
    const m = parseMarker(c.body, "weekly-sweep");
    if (!m?.kind || !m.sha || !m.verdict) continue;
    markers.push({
      run: m.run ?? "",
      kind: m.kind,
      sha: m.sha,
      verdict: m.verdict,
      createdAt: c.createdAt,
      reason: c.body.split("\n").slice(1).join(" ").trim(),
    });
  }
  return markers;
}

/**
 * A rerun or a later run of the same check supersedes the earlier one on the
 * same sha (e.g. `semver-label` fails before the label is added). Keep the newest.
 * @param {Check[]} checks
 * @returns {Check[]}
 */
export function latestChecks(checks) {
  const byName = new Map();
  for (const c of checks) {
    const prev = byName.get(c.name);
    if (!prev || (c.id ?? 0) >= (prev.id ?? 0)) byName.set(c.name, c);
  }
  return [...byName.values()];
}

/** @returns {boolean} */
function isProtectedPath(path) {
  return (
    PROTECTED_DIRS.some((dir) => path.startsWith(dir)) ||
    path === "CLAUDE.md" ||
    path.endsWith("/CLAUDE.md")
  );
}

/**
 * Sort one PR. A candidate still has to pass the "already judged",
 * protected-path, and cap steps in `planSweep`.
 * @param {PullRequest} pr
 * @param {number} now epoch ms
 * @returns {{ type: "report", status: ReportStatus, reason: string } | { type: "human", reason: string } | { type: "candidate", kind: FixEntry["kind"], reason: string }}
 */
function classify(pr, now) {
  const report = (status, reason) => ({ type: "report", status, reason });
  const human = (reason) => ({ type: "human", reason });
  const candidate = (kind, reason) => ({ type: "candidate", kind, reason });

  // 1. Not ours to touch.
  if (pr.draft) return report("skipped", "draft");
  if (pr.isFork) return report("skipped", "fork");
  if (pr.base !== "main") return report("skipped", `base is ${pr.base}`);
  // 2. Waiting for the owner.
  if (pr.labels.includes(NEEDS_HUMAN))
    return report("needs-human", "labeled needs-human");
  // 3. Someone is working on it.
  if (now - Date.parse(pr.activeAt) < STALL_MS)
    return report("active", "our activity within 24 hours");
  // 4. Only the owner's and Renovate's PRs are fixed.
  const isRenovate = pr.author === RENOVATE;
  if (pr.author !== OWNER && !isRenovate)
    return report("skipped", `author ${pr.author} is not the owner`);

  const checks = pr.checks.filter(
    (c) => !IGNORED_CHECK_PREFIXES.some((p) => c.name.startsWith(p)),
  );
  const failed = checks.filter(
    (c) =>
      c.status === "completed" && FAILED_CONCLUSIONS.has(c.conclusion ?? ""),
  );
  // 5. Claude cannot add labels.
  if (failed.length > 0 && failed.every((c) => c.name === SEMVER_CHECK))
    return human("add one semver:* label");
  // 6. Red CI, read before pending so a stuck check cannot hide a failure.
  if (failed.length > 0)
    return candidate(
      "ci",
      `CI failed (${failed.map((c) => c.name).join(", ")})`,
    );
  // 7. Pending.
  if (checks.some((c) => c.status !== "completed"))
    return report("waiting", "checks are running");

  // 8–9. Open review: tried once by the sweep, whatever the head sha is now.
  const review = pr.review;
  const tried =
    review !== null &&
    pr.sweepMarkers.some(
      (m) => m.kind === "review" && m.createdAt > review.createdAt,
    );
  if (!isRenovate && review !== null && !tried) {
    // Checked before `must`: an unreadable review must not pass as clean.
    if (review.malformed) return human("review could not be read");
    if (review.must > 0)
      return candidate("review", `review has ${review.must} must`);
  }

  // 10. Branch state. Renovate rebases its own branches.
  if (pr.mergeState === "BEHIND" || pr.mergeState === "DIRTY") {
    if (isRenovate)
      return report(
        "waiting",
        `branch is ${pr.mergeState}; Renovate rebases it`,
      );
    if (pr.mergeState === "BEHIND")
      return candidate("update", "branch is behind main");
    return human("conflicts need the owner");
  }
  // 11–12.
  if (MERGEABLE_STATES.has(pr.mergeState))
    return report("ready", "green and clean");
  return report("waiting", `merge state is ${pr.mergeState}`);
}

/**
 * @param {PullRequest[]} prs every open PR
 * @param {number} now epoch ms
 * @param {number} [cap]
 * @returns {Plan}
 */
export function planSweep(prs, now, cap = FIX_CAP) {
  /** @type {Plan} */
  const plan = { fix: [], human: [], report: [] };
  /** @type {{ pr: PullRequest, entry: FixEntry }[]} */
  const candidates = [];

  for (const pr of prs) {
    const c = classify(pr, now);
    if (c.type === "report") {
      plan.report.push({ pr: pr.number, status: c.status, reason: c.reason });
      continue;
    }
    if (c.type === "human") {
      plan.human.push({ pr: pr.number, reason: c.reason });
      continue;
    }
    // Already judged: nothing changed since Claude found nothing to do.
    const judged = pr.sweepMarkers.find(
      (m) => m.kind === c.kind && m.sha === pr.headSha && m.verdict === "ok",
    );
    if (judged) {
      plan.report.push({
        pr: pr.number,
        status: "no-change",
        reason: judged.reason || `${c.kind}: nothing to fix`,
      });
      continue;
    }
    // An update changes nothing in the PR's own diff, so it may touch any PR.
    if (c.kind !== "update") {
      const file = pr.files.find(isProtectedPath);
      if (file) {
        plan.human.push({
          pr: pr.number,
          reason: `${c.reason}; fix would touch a protected path (${file})`,
        });
        continue;
      }
    }
    candidates.push({
      pr,
      entry: {
        pr: pr.number,
        kind: c.kind,
        branch: pr.branch,
        sha: pr.headSha,
        reason: c.reason,
        ...(c.kind === "review" && pr.review?.id !== undefined
          ? { reviewId: pr.review.id }
          : {}),
      },
    });
  }

  candidates.sort((a, b) => a.pr.activeAt.localeCompare(b.pr.activeAt));
  for (const [i, { entry }] of candidates.entries()) {
    if (i < cap) plan.fix.push(entry);
    else
      plan.report.push({
        pr: entry.pr,
        status: "overflow",
        reason: `${entry.reason}; over the cap of ${cap}`,
      });
  }
  return plan;
}
