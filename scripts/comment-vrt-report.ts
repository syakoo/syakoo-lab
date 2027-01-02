/**
 * Post a PR comment summarising advisory VRT mismatches (append-only history).
 *
 * Runs inside the Playwright container, which ships neither `jq` nor `gh`,
 * so it relies on Node only.
 *
 * Expects: GH_TOKEN, GH_REPO, PR_NUMBER, RUN_URL, HAS_DIFFS
 * (GITHUB_API_URL is provided by Actions.)
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { globSync } from "glob";
import { z } from "zod";

const MARKER = "<!-- vrt-advisory -->";
const REPORT_DIR = resolve(
  import.meta.dirname,
  "../__snapshots__/vrt/__report__",
);
const MAX_MESSAGE_LENGTH = 120;

/** Written by `writeVrtMismatchReport` in `.storybook/test-runner.ts`. */
const reportSchema = z.object({
  storyId: z.string(),
  diffPercent: z.number().nullable(),
  diffPixels: z.number().nullable(),
  message: z.string(),
});
type Report = z.infer<typeof reportSchema>;

const envSchema = z.object({
  GH_TOKEN: z.string().min(1),
  GH_REPO: z.string().min(1),
  PR_NUMBER: z.string().min(1),
  RUN_URL: z.string().min(1),
  GITHUB_API_URL: z.string().default("https://api.github.com"),
});

const readReports = (): Report[] =>
  globSync("*.json", { cwd: REPORT_DIR, absolute: true })
    .sort()
    .map((file) => reportSchema.parse(JSON.parse(readFileSync(file, "utf8"))));

const formatDetail = ({ diffPercent, diffPixels, message }: Report): string => {
  if (diffPercent === null) {
    return message.replaceAll("|", "/").slice(0, MAX_MESSAGE_LENGTH);
  }
  return diffPixels === null
    ? `${diffPercent}%`
    : `${diffPercent}% (${diffPixels} px)`;
};

const buildBody = (reports: Report[], runUrl: string): string => {
  const rows = reports.map(
    (report) => `| \`${report.storyId}\` | ${formatDetail(report)} |`,
  );
  return `${MARKER}
### VRT diffs (advisory)

Snapshot mismatches do **not** fail CI. Accessibility checks still do.

Review the artifact if a diff looks unexpected; update baselines for intentional UI changes.

| Story | Diff |
| --- | --- |
${rows.join("\n")}

📦 [Workflow run / artifacts](${runUrl})`;
};

const main = async () => {
  if (process.env.HAS_DIFFS !== "true") {
    console.log(
      "No VRT mismatches; leaving any previous advisory comments in place.",
    );
    return;
  }

  const env = envSchema.parse(process.env);
  const response = await fetch(
    `${env.GITHUB_API_URL}/repos/${env.GH_REPO}/issues/${env.PR_NUMBER}/comments`,
    {
      method: "POST",
      headers: {
        Accept: "application/vnd.github+json",
        Authorization: `Bearer ${env.GH_TOKEN}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ body: buildBody(readReports(), env.RUN_URL) }),
    },
  );
  if (!response.ok) {
    throw new Error(
      `Failed to post the VRT comment: ${response.status} ${await response.text()}`,
    );
  }
  console.log(`Posted VRT advisory comment on PR #${env.PR_NUMBER}.`);
};

await main();
