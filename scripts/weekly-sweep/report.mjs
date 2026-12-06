/**
 * The weekly sweep's outcome and report: what each fix attempt did, and the
 * one issue the owner reads.
 *
 * Pure: `cli.mjs` reads the PRs again after the fix jobs and writes the result.
 *
 * Design: docs/changes/20261205-weekly-ai-maintenance/design.md
 */

export const REPORT_LABEL = "weekly-report";

/**
 * @typedef {import("./plan.mjs").Plan} Plan
 * @typedef {import("./plan.mjs").FixEntry} FixEntry
 * @typedef {import("./plan.mjs").SweepMarker} SweepMarker
 * @typedef {"fixed" | "needs-human" | "no-change" | "pushed-unfinished" | "unfinished" | "planned"} OutcomeKind
 * @typedef {{ pr: number, kind: FixEntry["kind"], outcome: OutcomeKind, reason: string }} Outcome
 * @typedef {{ number: number, title: string }} Issue
 */

/**
 * Work out what each fix attempt did from what it left on GitHub.
 * @param {FixEntry[]} fix
 * @param {Record<number, { headSha: string, marker: SweepMarker | null }>} after
 *   `marker`: the newest trusted marker of this run for the PR
 * @returns {Outcome[]}
 */
export function settle(fix, after) {
  return fix.map((entry) => {
    const now = after[entry.pr];
    const base = { pr: entry.pr, kind: entry.kind };
    const marker = now?.marker ?? null;
    if (marker?.verdict === "pushed")
      return {
        ...base,
        outcome: "fixed",
        reason: marker.reason || "pushed; CI result next week",
      };
    if (marker?.verdict === "human")
      return {
        ...base,
        outcome: "needs-human",
        reason: marker.reason || "Claude asked for a human",
      };
    if (marker?.verdict === "ok")
      return {
        ...base,
        outcome: "no-change",
        reason: marker.reason || "nothing to fix",
      };
    if (now && now.headSha !== entry.sha)
      return {
        ...base,
        outcome: "pushed-unfinished",
        reason:
          "head moved but no marker (the attempt stopped after a push, or someone else pushed) — check it",
      };
    return {
      ...base,
      outcome: "unfinished",
      reason:
        "stopped before finishing (turn limit, crash or cancel); next week",
    };
  });
}

/**
 * PRs to label `needs-human` now: the plan's, plus Claude's `human` verdicts.
 * @param {Plan} plan
 * @param {Outcome[]} outcomes
 * @returns {number[]}
 */
export function toLabel(plan, outcomes) {
  return [
    ...plan.human.map((h) => h.pr),
    ...outcomes.filter((o) => o.outcome === "needs-human").map((o) => o.pr),
  ];
}

/**
 * The report issue body. Empty sections are left out.
 * @param {Plan} plan
 * @param {Outcome[]} outcomes
 * @param {Issue[]} issues open issues, report issues excluded
 * @param {string} runUrl
 * @returns {string}
 */
export function renderReport(plan, outcomes, issues, runUrl) {
  // Reasons quote check names and Claude's text, and anyone can title an issue:
  // keep them from mentioning anyone.
  const quiet = (text) => text.replaceAll("@", "@\u200b");
  const line = (pr, text) => `- #${pr}: ${quiet(text)}`;
  const byOutcome = (...kinds) =>
    outcomes
      .filter((o) => kinds.includes(o.outcome))
      .map((o) => line(o.pr, `${o.kind}: ${o.reason}`));
  const byStatus = (...statuses) =>
    plan.report
      .filter((r) => statuses.includes(r.status))
      .map((r) => line(r.pr, `${r.status}: ${r.reason}`));

  /** @type {[string, string[]][]} */
  const sections = [
    [
      "Needs human",
      [
        ...plan.human.map((h) => line(h.pr, `newly labeled: ${h.reason}`)),
        ...outcomes
          .filter((o) => o.outcome === "needs-human")
          .map((o) => line(o.pr, `newly labeled: ${o.kind}: ${o.reason}`)),
        ...byStatus("needs-human"),
      ],
    ],
    ["Fixed", byOutcome("fixed")],
    ["Would fix (dry run)", byOutcome("planned")],
    [
      "Unfinished",
      [
        ...byOutcome("pushed-unfinished", "unfinished"),
        ...byStatus("overflow"),
      ],
    ],
    ["Ready to merge", byStatus("ready")],
    [
      "No change, active, waiting",
      [
        ...byOutcome("no-change"),
        ...byStatus("no-change", "active", "waiting"),
      ],
    ],
    ["Skipped", byStatus("skipped")],
    ["Open issues", issues.map((i) => `- #${i.number} ${quiet(i.title)}`)],
  ];

  const body = sections
    .filter(([, lines]) => lines.length > 0)
    .map(([title, lines]) => `## ${title}\n\n${lines.join("\n")}`);
  if (body.length === 0) body.push("Nothing to report.");
  return [
    ...body,
    `---\n\nRun: ${runUrl}. Remove \`needs-human\` from a PR to hand it back to the next sweep.`,
  ].join("\n\n");
}
