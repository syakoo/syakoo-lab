import { describe, expect, it } from "vitest";

import { renderReport, settle, toLabel } from "./report.mjs";

const entry = (pr, kind = "ci") => ({
  pr,
  kind,
  branch: "b",
  sha: "s0",
  reason: "r",
});
const marker = (verdict, reason = "why") => ({
  run: "9",
  kind: "ci",
  sha: "s0",
  verdict,
  createdAt: "2026-12-07T00:10:00Z",
  reason,
});

describe("settle", () => {
  it("maps each marker verdict to an outcome (E2)", () => {
    const out = settle([entry(1), entry(2), entry(3)], {
      1: { headSha: "s1", marker: marker("pushed") },
      2: { headSha: "s0", marker: marker("human", "needs a design call") },
      3: { headSha: "s0", marker: marker("ok", "flaky") },
    });
    expect(out.map((o) => o.outcome)).toEqual([
      "fixed",
      "needs-human",
      "no-change",
    ]);
    expect(out[1].reason).toBe("needs a design call");
  });

  it("never reports a push without a marker as fixed (E1)", () => {
    const [o] = settle([entry(1)], { 1: { headSha: "s1", marker: null } });
    expect(o.outcome).toBe("pushed-unfinished");
  });

  it("reports no push and no marker as unfinished (E1)", () => {
    const [o] = settle([entry(1)], { 1: { headSha: "s0", marker: null } });
    expect(o.outcome).toBe("unfinished");
  });
});

describe("toLabel", () => {
  it("labels the plan's human PRs and Claude's human verdicts only (7, E1)", () => {
    const plan = { fix: [], human: [{ pr: 4, reason: "x" }], report: [] };
    const outcomes = settle([entry(1), entry(2)], {
      1: { headSha: "s0", marker: marker("human") },
      2: { headSha: "s0", marker: null },
    });
    expect(toLabel(plan, outcomes)).toEqual([4, 1]);
  });
});

describe("renderReport", () => {
  const plan = {
    fix: [entry(1)],
    human: [{ pr: 2, reason: "conflicts need the owner" }],
    report: [
      { pr: 3, status: "needs-human", reason: "labeled needs-human" },
      { pr: 4, status: "ready", reason: "green and clean" },
      { pr: 5, status: "overflow", reason: "over the cap of 5" },
      { pr: 6, status: "active", reason: "our activity within 24 hours" },
      { pr: 7, status: "skipped", reason: "draft" },
    ],
  };
  const outcomes = settle(plan.fix, {
    1: { headSha: "s1", marker: marker("pushed") },
  });
  const body = renderReport(
    plan,
    outcomes,
    [{ number: 10, title: "Idea" }],
    "https://run",
  );

  it("lists every section with its PRs (10)", () => {
    for (const heading of [
      "## Needs human",
      "## Fixed",
      "## Unfinished",
      "## Ready to merge",
      "## No change, active, waiting",
      "## Skipped",
      "## Open issues",
    ]) {
      expect(body).toContain(heading);
    }
    expect(body).toContain("- #2: newly labeled: conflicts need the owner");
    expect(body).toContain("- #3: needs-human: labeled needs-human");
    expect(body).toContain("- #1: ci: why");
    expect(body).toContain("- #5: overflow: over the cap of 5");
    expect(body).toContain("- #10 Idea");
    expect(body).toContain("https://run");
  });

  it("orders needs human first and leaves out empty sections", () => {
    expect(body.indexOf("## Needs human")).toBeLessThan(
      body.indexOf("## Fixed"),
    );
    expect(body).not.toContain("Would fix");
  });

  it("does not let a reason mention anyone", () => {
    const out = renderReport(
      { fix: [], human: [{ pr: 1, reason: "ask @someone" }], report: [] },
      [],
      [],
      "u",
    );
    expect(out).not.toContain("@someone");
  });

  it("does not let an issue title mention anyone", () => {
    const out = renderReport(
      { fix: [], human: [], report: [] },
      [],
      [{ number: 1, title: "ping @someone" }],
      "u",
    );
    expect(out).not.toContain("@someone");
  });

  it("says so when there is nothing", () => {
    expect(
      renderReport({ fix: [], human: [], report: [] }, [], [], "u"),
    ).toContain("Nothing to report.");
  });
});
