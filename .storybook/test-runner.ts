import fs from "node:fs/promises";
import path from "node:path";
import {
  getStoryContext,
  type TestRunnerConfig,
  waitForPageReady,
} from "@storybook/test-runner";
import { checkA11y, injectAxe } from "axe-playwright";
import { toMatchImageSnapshot } from "jest-image-snapshot";
import { INITIAL_VIEWPORTS } from "storybook/viewport";

import {
  primaryWebFontFamilies,
  primaryWebFontWeights,
} from "../src/shared/design-system/tokens/font/web-fonts.ts";
import {
  DEFAULT_DETERMINISTIC_RANDOM_SEED,
  DETERMINISTIC_RANDOM_SEED_GLOBAL_KEY,
} from "../src/shared/test-utils/random/random.fixture.ts";

const DEFAULT_VIEWPORT_SIZE = { width: 1280, height: 720 };
const SKIP_VRT_TAG = "skip-vrt";
const VRT_SNAPSHOTS_DIR = `${process.cwd()}/__snapshots__/vrt`;
const VRT_RECEIVED_DIR = `${VRT_SNAPSHOTS_DIR}/__received_output__`;
const VRT_REPORT_DIR = `${VRT_SNAPSHOTS_DIR}/__report__`;
const SNAPSHOT_FAILURE_THRESHOLD_PIXELS = 0;
/** Soft-fail snapshot mismatches on CI so a11y can still block; local stays strict. */
const VRT_ADVISORY = process.env.CI === "true";
const STORY_RENDER_TIMEOUT_MS = 10_000;
const STORY_SETTLE_QUIET_MS = 300;
const SUBRESOURCE_TIMEOUT_MS = 5_000;
/**
 * "Today" for every story, so output derived from the current date (footer
 * year, article age) does not drift from the baselines as time passes.
 */
const STORY_NOW = new Date("2027-01-02T00:00:00Z");

const pagesWithDeterministicRandomSeed = new WeakSet<object>();
const pagesWithFixedClock = new WeakSet<object>();
const pagesWithFaviconMock = new WeakSet<object>();
const DUMMY_FAVICON_PATH = `${process.cwd()}/public/img/dummy/dummy-50x50.png`;

/** Snap animations/transitions to done (with reducedMotion in preVisit). */
const DISABLE_ANIMATIONS_CSS = `
  *, *::before, *::after {
    animation-duration: 0.001ms !important;
    animation-delay: 0ms !important;
    transition-duration: 0.001ms !important;
    transition-delay: 0ms !important;
  }
`;

const vrtStoryIds = new Set<string>();

type VrtMismatchReport = {
  storyId: string;
  diffPercent: number | null;
  diffPixels: number | null;
  message: string;
};

const DIFF_MESSAGE_RE =
  /was ([\d.]+)% different from snapshot \((\d+) differing pixels\)/;

const parseVrtMismatch = (
  storyId: string,
  error: unknown,
): VrtMismatchReport => {
  const message = error instanceof Error ? error.message : String(error);
  const match = DIFF_MESSAGE_RE.exec(message);
  return {
    storyId,
    diffPercent: match ? Number(match[1]) : null,
    diffPixels: match ? Number(match[2]) : null,
    message: message.split("\n")[0] ?? message,
  };
};

const writeVrtMismatchReport = async (report: VrtMismatchReport) => {
  await fs.mkdir(VRT_REPORT_DIR, { recursive: true });
  const filePath = path.join(VRT_REPORT_DIR, `${report.storyId}.json`);
  await fs.writeFile(filePath, `${JSON.stringify(report, null, 2)}\n`);
};

const config: TestRunnerConfig = {
  setup() {
    expect.extend({ toMatchImageSnapshot });
  },

  async preVisit(page, context) {
    if (!pagesWithDeterministicRandomSeed.has(page)) {
      const payload = {
        key: DETERMINISTIC_RANDOM_SEED_GLOBAL_KEY,
        seed: DEFAULT_DETERMINISTIC_RANDOM_SEED,
      };
      await page.addInitScript(({ key, seed }) => {
        Object.assign(globalThis, { [key]: seed });
      }, payload);
      await page.evaluate(({ key, seed }) => {
        Object.assign(globalThis, { [key]: seed });
      }, payload);
      pagesWithDeterministicRandomSeed.add(page);
    }

    // Freezes `Date` only; timers keep running, so settle waits still work.
    if (!pagesWithFixedClock.has(page)) {
      await page.clock.setFixedTime(STORY_NOW);
      pagesWithFixedClock.add(page);
    }

    // Serve a local dummy for Google S2 so LinkCard stories stay network-free
    // in VRT without a test-only faviconSrc prop on the component.
    // Scoped to LinkCard story ids so other stories are not silently intercepted.
    const isLinkCardStory = context.id.includes("writing-detail-mdx-link-card");
    if (isLinkCardStory && !pagesWithFaviconMock.has(page)) {
      await page.route("https://www.google.com/s2/favicons**", (route) =>
        route.fulfill({
          path: DUMMY_FAVICON_PATH,
          contentType: "image/png",
        }),
      );
      pagesWithFaviconMock.add(page);
    } else if (!isLinkCardStory && pagesWithFaviconMock.has(page)) {
      await page.unroute("https://www.google.com/s2/favicons**");
      pagesWithFaviconMock.delete(page);
    }

    await injectAxe(page);

    const storyContext = await getStoryContext(page, context);

    // @ts-expect-error storyGlobals は Storybook 10 で追加されたが型定義が未対応
    const viewportName = storyContext.storyGlobals?.viewport?.value as
      | string
      | undefined;
    const viewportParameter = viewportName
      ? INITIAL_VIEWPORTS[viewportName as keyof typeof INITIAL_VIEWPORTS]
      : undefined;

    if (viewportParameter) {
      const viewportSize = Object.fromEntries(
        Object.entries(viewportParameter.styles).map(([screen, size]) => [
          screen,
          Number.parseInt(size as string, 10),
        ]),
      ) as { width: number; height: number };
      await page.setViewportSize(viewportSize);
    } else {
      await page.setViewportSize(DEFAULT_VIEWPORT_SIZE);
    }

    if (!storyContext.tags?.includes(SKIP_VRT_TAG)) {
      vrtStoryIds.add(context.id);
      await page.emulateMedia({ reducedMotion: "reduce" });
      await page.addStyleTag({ content: DISABLE_ANIMATIONS_CSS });
    }
  },

  async postVisit(page, context) {
    await page.waitForLoadState("networkidle");

    await checkA11y(page, "#storybook-root", {
      includedImpacts: ["critical"],
      detailedReport: true,
      detailedReportOptions: { html: true },
    });

    if (vrtStoryIds.has(context.id)) {
      await waitForPageReady(page);

      // Wait for RSC to finish committing (null → use skip-vrt).
      await page
        .evaluate(
          async ({ quietMs, timeoutMs }) => {
            const root = document.getElementById("storybook-root");
            if (!root) {
              throw new Error("#storybook-root missing");
            }
            await new Promise<void>((resolve, reject) => {
              const maxTimer = setTimeout(() => {
                cleanup();
                reject(new Error("story settle timeout"));
              }, timeoutMs);
              let quietTimer: ReturnType<typeof setTimeout>;
              const cleanup = () => {
                clearTimeout(maxTimer);
                clearTimeout(quietTimer);
                observer.disconnect();
              };
              const scheduleQuiet = () => {
                clearTimeout(quietTimer);
                quietTimer = setTimeout(() => {
                  cleanup();
                  resolve();
                }, quietMs);
              };
              const observer = new MutationObserver(scheduleQuiet);
              observer.observe(root, {
                childList: true,
                subtree: true,
                characterData: true,
              });
              scheduleQuiet();
            });
          },
          {
            quietMs: STORY_SETTLE_QUIET_MS,
            timeoutMs: STORY_RENDER_TIMEOUT_MS,
          },
        )
        .catch((cause: unknown) => {
          throw new Error(
            `Story did not settle: ${context.id}. Fix the story or opt out with tags: ["skip-vrt"].`,
            { cause },
          );
        });

      const isEmpty = await page.evaluate(
        () =>
          (document.getElementById("storybook-root")?.innerHTML.length ?? 0) ===
          0,
      );
      if (isEmpty) {
        throw new Error(
          `Story rendered nothing: ${context.id}. Fix the story, or opt out with tags: ["skip-vrt"] when null is intentional.`,
        );
      }

      // Images, iframes, fonts — load Noto with page text for CJK subsets.
      await page.evaluate(
        async ({ families, weights, timeoutMs }) => {
          const settled = (element: HTMLElement, isLoaded: boolean) =>
            isLoaded ||
            Promise.race([
              new Promise<void>((resolve) => {
                element.addEventListener("load", () => resolve(), {
                  once: true,
                });
                element.addEventListener("error", () => resolve(), {
                  once: true,
                });
              }),
              new Promise<void>((resolve) => setTimeout(resolve, timeoutMs)),
            ]);

          // Unloaded iframe looks "complete" on about:blank — wait for real URL.
          const iframeLoaded = (iframe: HTMLIFrameElement) => {
            try {
              const doc = iframe.contentDocument;
              return (
                doc?.readyState === "complete" && doc.URL !== "about:blank"
              );
            } catch {
              return false;
            }
          };

          await Promise.all([
            ...[...document.images].map((img) => settled(img, img.complete)),
            ...[...document.querySelectorAll("iframe")].map((iframe) =>
              settled(iframe, iframeLoaded(iframe)),
            ),
            document.fonts.ready,
          ]);

          const root = document.getElementById("storybook-root");
          const pageText = root?.innerText ?? "";
          const sampleByFamily: Record<string, string> = {
            Roboto: "ABCabc0123",
            "Noto Sans JP": `${pageText}あ`,
          };

          const jobs = families.flatMap((family) => {
            const sample = sampleByFamily[family] ?? pageText;
            return weights.map((weight) => {
              const descriptor = `${weight} 16px "${family}"`;
              return { descriptor, sample };
            });
          });

          await Promise.all(
            jobs.map(({ descriptor, sample }) =>
              document.fonts.load(descriptor, sample),
            ),
          );

          const missing = jobs
            .filter(
              ({ descriptor, sample }) =>
                !document.fonts.check(descriptor, sample),
            )
            .map(({ descriptor }) => descriptor);
          if (missing.length > 0) {
            throw new Error(
              `Primary webfonts unavailable after load: ${missing.join(", ")}`,
            );
          }
        },
        {
          families: [...primaryWebFontFamilies],
          weights: [...primaryWebFontWeights],
          timeoutMs: SUBRESOURCE_TIMEOUT_MS,
        },
      );
      const image = await page.screenshot();
      try {
        // biome-ignore lint/suspicious/noExplicitAny: jest-image-snapshot extends expect at runtime
        (expect(image) as any).toMatchImageSnapshot({
          customSnapshotsDir: VRT_SNAPSHOTS_DIR,
          customSnapshotIdentifier: context.id,
          storeReceivedOnFailure: true,
          customReceivedDir: VRT_RECEIVED_DIR,
          failureThreshold: SNAPSHOT_FAILURE_THRESHOLD_PIXELS,
          failureThresholdType: "pixel",
        });
      } catch (error) {
        if (!VRT_ADVISORY) {
          throw error;
        }
        // jest-image-snapshot increments snapshotState.unmatched before expect
        // throws. Catching the throw alone still leaves Jest exiting 1 at the
        // end ("N snapshot failed"). Undo the counter so advisory diffs stay
        // non-blocking; a11y failures in this job remain hard-fail.
        const snapshotState = (
          expect as unknown as {
            getState: () => { snapshotState?: { unmatched: number } };
          }
        ).getState().snapshotState;
        if (snapshotState != null && snapshotState.unmatched > 0) {
          snapshotState.unmatched -= 1;
        }
        const report = parseVrtMismatch(context.id, error);
        await writeVrtMismatchReport(report);
        const detail =
          report.diffPercent == null
            ? report.message
            : `${report.diffPercent}% (${report.diffPixels ?? "?"} px)`;
        // GitHub Actions picks up ::warning annotations from stdout/stderr.
        // console.warn itself does not fail the job.
        // biome-ignore lint/suspicious/noConsole: emit CI warning annotation for VRT soft-fail
        console.warn(`::warning title=VRT mismatch::${context.id} — ${detail}`);
      }
    }
  },

  tags: {
    skip: ["test:skip"],
  },
};

export default config;
