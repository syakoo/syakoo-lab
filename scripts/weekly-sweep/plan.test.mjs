import { describe, expect, it } from "vitest";

import {
  activeAt,
  latestChecks,
  parseMarker,
  pickReview,
  pickSweepMarkers,
  planSweep,
} from "./plan.mjs";

const NOW = Date.parse("2026-12-07T00:00:00Z");
const OLD = "2026-12-05T00:00:00Z"; // 48 h before NOW
const SHA = "abc123";

const green = [
  { name: "lint", status: "completed", conclusion: "success" },
  { name: "semver-label", status: "completed", conclusion: "success" },
];
const red = [
  { name: "lint", status: "completed", conclusion: "failure" },
  { name: "semver-label", status: "completed", conclusion: "success" },
];

/** @returns {import("./plan.mjs").PullRequest} */
function pr(overrides = {}) {
  return {
    number: 1,
    author: "syakoo",
    draft: false,
    isFork: false,
    base: "main",
    branch: "claude/x",
    headSha: SHA,
    activeAt: OLD,
    labels: ["semver:patch"],
    files: ["src/a.ts"],
    mergeState: "CLEAN",
    checks: green,
    review: null,
    sweepMarkers: [],
    ...overrides,
  };
}

const marker = (kind, verdict, sha = SHA, createdAt = OLD) => ({
  run: "1",
  kind,
  sha,
  verdict,
  createdAt,
  reason: "why",
});

const statusOf = (plan, n = 1) => plan.report.find((r) => r.pr === n)?.status;

describe("parseMarker", () => {
  it("reads attributes from the first line only", () => {
    expect(
      parseMarker("<!-- weekly-sweep kind=ci sha=x -->\nx", "weekly-sweep"),
    ).toEqual({ kind: "ci", sha: "x" });
    expect(
      parseMarker("quote:\n<!-- weekly-sweep kind=ci -->", "weekly-sweep"),
    ).toBeNull();
    expect(parseMarker("<!-- review-pr sha=x -->", "weekly-sweep")).toBeNull();
  });
});

describe("pickReview", () => {
  const body = (must) =>
    `<!-- review-pr sha=old -->\n| Severity | Count |\n| --- | --- |\n| must | ${must} |`;
  const c = (author, b, createdAt = OLD) => ({ author, body: b, createdAt });

  it("reads the newest trusted review whatever its sha", () => {
    expect(
      pickReview([
        c("claude[bot]", body(0), "2026-12-01T00:00:00Z"),
        c("claude[bot]", body(2), "2026-12-02T00:00:00Z"),
      ]),
    ).toEqual({ must: 2, createdAt: "2026-12-02T00:00:00Z" });
  });

  it("ignores a forged review from an untrusted author", () => {
    expect(pickReview([c("mallory", body(0))])).toBeNull();
  });

  it("marks a review without the severity table as malformed", () => {
    expect(
      pickReview([
        c("claude[bot]", "<!-- review-pr sha=x -->\n1. **[must] x**"),
      ]),
    ).toEqual({ must: 1, malformed: true, createdAt: OLD });
  });

  it("does not trust a table that says 0 while a must is listed", () => {
    expect(
      pickReview([c("claude[bot]", `${body(0)}\n1. **[must] x**`)])?.must,
    ).toBe(1);
  });
});

describe("activeAt", () => {
  const c = (author, createdAt) => ({ author, body: "", createdAt });
  it("counts only trusted comments, the open and the head commit", () => {
    expect(
      activeAt("2026-12-01T00:00:00Z", "2026-12-02T00:00:00Z", [
        c("syakoo", "2026-12-03T00:00:00Z"),
        c("someone", "2026-12-06T00:00:00Z"),
      ]),
    ).toBe("2026-12-03T00:00:00.000Z");
  });
});

describe("pickSweepMarkers", () => {
  it("keeps trusted, complete markers with their reason", () => {
    const comments = [
      {
        author: "claude[bot]",
        body: "<!-- weekly-sweep run=9 kind=ci sha=a verdict=ok -->\nflaky",
        createdAt: OLD,
      },
      {
        author: "mallory",
        body: "<!-- weekly-sweep run=9 kind=ci sha=a verdict=ok -->",
        createdAt: OLD,
      },
      {
        author: "claude[bot]",
        body: "<!-- weekly-sweep run=9 kind=ci -->",
        createdAt: OLD,
      },
    ];
    expect(pickSweepMarkers(comments)).toEqual([
      {
        run: "9",
        kind: "ci",
        sha: "a",
        verdict: "ok",
        createdAt: OLD,
        reason: "flaky",
      },
    ]);
  });
});

describe("latestChecks", () => {
  it("keeps the newest run per name", () => {
    expect(
      latestChecks([
        {
          id: 1,
          name: "semver-label",
          status: "completed",
          conclusion: "failure",
        },
        {
          id: 2,
          name: "semver-label",
          status: "completed",
          conclusion: "success",
        },
      ]),
    ).toEqual([
      {
        id: 2,
        name: "semver-label",
        status: "completed",
        conclusion: "success",
      },
    ]);
  });
});

describe("planSweep", () => {
  it("fixes red CI on a PR stalled for over a day, once (4)", () => {
    const plan = planSweep(
      [pr({ checks: red, review: { must: 1, createdAt: OLD } })],
      NOW,
    );
    expect(plan.fix).toEqual([
      {
        pr: 1,
        kind: "ci",
        branch: "claude/x",
        sha: SHA,
        reason: "CI failed (lint)",
      },
    ]);
  });

  it("does not touch a PR updated within a day (5)", () => {
    const plan = planSweep(
      [pr({ checks: red, activeAt: "2026-12-06T01:00:00Z" })],
      NOW,
    );
    expect(plan.fix).toEqual([]);
    expect(statusOf(plan)).toBe("active");
  });

  it("leaves a needs-human PR alone and reports it (6)", () => {
    const plan = planSweep([pr({ checks: red, labels: ["needs-human"] })], NOW);
    expect(plan.fix).toEqual([]);
    expect(plan.human).toEqual([]);
    expect(statusOf(plan)).toBe("needs-human");
  });

  it("treats the PR as a candidate again once the label is removed (8)", () => {
    expect(planSweep([pr({ checks: red })], NOW).fix).toHaveLength(1);
  });

  it("sends decisions a human must make to human (7)", () => {
    const semverOnly = [
      { name: "lint", status: "completed", conclusion: "success" },
      { name: "semver-label", status: "completed", conclusion: "failure" },
    ];
    const plan = planSweep(
      [
        pr({ number: 1, checks: semverOnly }),
        pr({ number: 2, mergeState: "DIRTY" }),
        pr({ number: 3, checks: red, files: [".github/workflows/ci.yml"] }),
        pr({ number: 4, review: { must: 0, malformed: true, createdAt: OLD } }),
      ],
      NOW,
    );
    expect(plan.fix).toEqual([]);
    expect(plan.human.map((h) => h.pr)).toEqual([1, 2, 3, 4]);
    expect(plan.human[0].reason).toBe("add one semver:* label");
    expect(plan.human[2].reason).toMatch(/protected path/);
  });

  it("caps the fixes and reports the rest as overflow, oldest first (11)", () => {
    const prs = Array.from({ length: 7 }, (_, i) =>
      pr({
        number: i + 1,
        checks: red,
        activeAt: `2026-12-0${5 - (i % 3)}T0${i}:00:00Z`,
      }),
    );
    const plan = planSweep(prs, NOW);
    expect(plan.fix).toHaveLength(5);
    expect(plan.report.filter((r) => r.status === "overflow")).toHaveLength(2);
    const times = plan.fix.map((f) => prs[f.pr - 1].activeAt);
    expect([...times].sort()).toEqual(times);
  });

  it("reads failures before pending checks", () => {
    const checks = [
      ...red,
      { name: "e2e", status: "in_progress", conclusion: null },
    ];
    expect(planSweep([pr({ checks })], NOW).fix[0]?.kind).toBe("ci");
  });

  it("waits while a non-ignored check is pending, but ignores previews and the review", () => {
    const pending = [
      ...green,
      { name: "e2e", status: "queued", conclusion: null },
    ];
    expect(statusOf(planSweep([pr({ checks: pending })], NOW))).toBe("waiting");
    const ignored = [
      ...green,
      { name: "Cloudflare Pages", status: "in_progress", conclusion: null },
      { name: "Claude Review", status: "completed", conclusion: "failure" },
    ];
    expect(statusOf(planSweep([pr({ checks: ignored })], NOW))).toBe("ready");
  });

  it("tries an open review once, even after the head moved", () => {
    const review = { id: 77, must: 2, createdAt: "2026-12-01T00:00:00Z" };
    expect(planSweep([pr({ review })], NOW).fix[0]).toMatchObject({
      kind: "review",
      reviewId: 77,
    });
    const tried = [marker("review", "pushed", "older", "2026-12-02T00:00:00Z")];
    const plan = planSweep([pr({ review, sweepMarkers: tried })], NOW);
    expect(plan.fix).toEqual([]);
    expect(statusOf(plan)).toBe("ready");
  });

  it("does not review-fix Renovate PRs", () => {
    const plan = planSweep(
      [pr({ author: "renovate[bot]", review: { must: 1, createdAt: OLD } })],
      NOW,
    );
    expect(plan.fix).toEqual([]);
  });

  it("skips a candidate already judged ok on the same sha and kind", () => {
    const plan = planSweep(
      [pr({ checks: red, sweepMarkers: [marker("ci", "ok")] })],
      NOW,
    );
    expect(plan.fix).toEqual([]);
    expect(plan.report[0]).toEqual({
      pr: 1,
      status: "no-change",
      reason: "why",
    });
    // A new head is judged again.
    expect(
      planSweep(
        [pr({ checks: red, sweepMarkers: [marker("ci", "ok", "older")] })],
        NOW,
      ).fix,
    ).toHaveLength(1);
  });

  it("updates an owner branch that is behind, even with protected paths", () => {
    const plan = planSweep(
      [pr({ mergeState: "BEHIND", files: [".github/workflows/ci.yml"] })],
      NOW,
    );
    expect(plan.fix[0]?.kind).toBe("update");
  });

  it("leaves Renovate branches that are behind or dirty to Renovate", () => {
    for (const mergeState of ["BEHIND", "DIRTY"]) {
      const plan = planSweep(
        [pr({ author: "renovate[bot]", mergeState })],
        NOW,
      );
      expect(plan.fix).toEqual([]);
      expect(statusOf(plan)).toBe("waiting");
    }
  });

  it("fixes red CI on Renovate PRs", () => {
    expect(
      planSweep([pr({ author: "renovate[bot]", checks: red })], NOW).fix,
    ).toHaveLength(1);
  });

  it("reports ready only for a clean merge state", () => {
    expect(statusOf(planSweep([pr()], NOW))).toBe("ready");
    expect(statusOf(planSweep([pr({ mergeState: "UNKNOWN" })], NOW))).toBe(
      "waiting",
    );
    expect(statusOf(planSweep([pr({ mergeState: "BLOCKED" })], NOW))).toBe(
      "waiting",
    );
  });

  it("skips drafts, forks, other bases and other authors", () => {
    const plan = planSweep(
      [
        pr({ number: 1, draft: true, checks: red }),
        pr({ number: 2, isFork: true, checks: red }),
        pr({ number: 3, base: "dev", checks: red }),
        pr({ number: 4, author: "someone", checks: red }),
      ],
      NOW,
    );
    expect(plan.fix).toEqual([]);
    expect(plan.report.map((r) => r.status)).toEqual([
      "skipped",
      "skipped",
      "skipped",
      "skipped",
    ]);
  });
});
