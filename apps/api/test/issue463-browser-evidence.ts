import { createHash } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { resolve } from "node:path";

import type { acquireIssue463BrowserTarget } from "./issue463-browser-target";

type Target = Awaited<ReturnType<typeof acquireIssue463BrowserTarget>>;

interface ScreenshotLocator {
  scrollIntoViewIfNeeded(): Promise<void>;
  screenshot(options: { path: string; animations: "disabled" }): Promise<Buffer>;
  boundingBox(): Promise<{ x: number; y: number; width: number; height: number } | null>;
}
interface CaptureContext {
  locale: string; theme: string | null; direction: string;
  dpr: number; viewport: { width: number; height: number };
  fontFamily: string; fontStatus: string; browser: string;
}
interface ScreenshotPage {
  screenshot(options: { path: string; animations: "disabled"; fullPage: boolean }): Promise<Buffer>;
  evaluate<T>(fn: () => T | Promise<T>): Promise<T>;
  waitForTimeout(ms: number): Promise<void>;
}
// Browser globals are intentionally module-local, not DOM lib overloads in API.
declare const document: {
  fonts: { ready: Promise<unknown>; status: string };
  documentElement: { lang: string; dir: string; getAttribute(name: string): string | null };
  body: unknown;
};
declare const innerWidth: number;
declare const innerHeight: number;
declare const devicePixelRatio: number;
declare const navigator: { userAgent: string };
declare function getComputedStyle(element: unknown): { fontFamily: string };

async function settledCaptureContext(page: ScreenshotPage): Promise<CaptureContext> {
  await page.evaluate(async () => { await document.fonts.ready; });
  // Same stabilization interval as immutable Guest verify.cjs.
  await page.waitForTimeout(300);
  return page.evaluate(() => ({
    locale: document.documentElement.lang,
    theme: document.documentElement.getAttribute("data-theme"),
    direction: document.documentElement.dir,
    dpr: devicePixelRatio, viewport: { width: innerWidth, height: innerHeight },
    fontFamily: getComputedStyle(document.body).fontFamily,
    fontStatus: document.fonts.status, browser: navigator.userAgent,
  }));
}

/** Candidate-only synthetic browser captures, NOT frozen pixel acceptance. */
export async function createIssue463BrowserEvidence(target: Target) {
  if (!/^[a-f0-9]{32}$/.test(target.owner) || !/^[a-f0-9]{40}$/.test(target.candidate)) {
    throw new Error("Issue463 invalid evidence owner/candidate.");
  }
  const parent = resolve(process.cwd(), "../../tmp/issue463-p7-proof");
  const directory = resolve(parent, target.owner);
  await mkdir(parent, { recursive: true });
  await mkdir(directory);
  const captures: { name: string; sha256: string; context: CaptureContext; region?: {x:number;y:number;width:number;height:number} }[] = [];
  return {
    async capture(page: ScreenshotPage, name: string, region?: ScreenshotLocator) {
      if (!/^[a-z0-9-]{1,60}$/.test(name) || captures.some(item => item.name === name)) {
        throw new Error("Issue463 duplicate/invalid capture identity.");
      }
      const filename = name + ".png";
      if (region) await region.scrollIntoViewIfNeeded();
      const context = await settledCaptureContext(page);
      const bounds = region ? await region.boundingBox() : null;
      if (region && !bounds) throw Error("Issue463 capture region not visible.");
      const bytes = region ? await region.screenshot({
        path: resolve(directory, filename), animations: "disabled",
      }) : await page.screenshot({
        path: resolve(directory, filename), animations: "disabled", fullPage: true,
      });
      captures.push({ name, sha256: createHash("sha256").update(bytes).digest("hex"), context, ...(bounds ? {region: bounds} : {}) });
      await writeFile(resolve(directory, "manifest.json"), JSON.stringify({
        candidate: target.candidate, owner: target.owner, synthetic: true,
        pixelAcceptance: false, captures,
      }, null, 2) + "\n");
    },
  };
}
