import { createHash } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import process from "node:process";
import sharp from "sharp";

import type { acquireIssue463BrowserTarget } from "./issue463-browser-target";
import {
  settledIssue463CaptureContext,
  type CaptureContext,
  type ContextPage,
} from "./issue463-browser-capture-context";

type Target = Awaited<ReturnType<typeof acquireIssue463BrowserTarget>>;
type Rect = { x: number; y: number; width: number; height: number };

interface ScreenshotLocator {
  scrollIntoViewIfNeeded(): Promise<void>;
  boundingBox(): Promise<Rect | null>;
  evaluate(fn: (element: BrowserElement) => void): Promise<void>;
}
interface BrowserElement {
  parentElement: BrowserElement | null;
  scrollTop: number;
  scrollLeft: number;
}
interface ScreenshotPage extends ContextPage {
  screenshot(options: {
    path?: string; animations: "disabled"; fullPage: boolean;
  }): Promise<Buffer>;
}

interface CaptureRegion {
  viewport: Rect;
  document: Rect;
  clipPixels: { left: number; top: number; width: number; height: number };
}
declare const window: { scrollTo(x: number, y: number): void };

/** Numeric geometry only: never record rendered text, URLs, tokens or comments. */
function captureGeometry(
  name: string,
  context: CaptureContext,
  bounds: Rect | null,
  image?: { width?: number | undefined; height?: number | undefined },
): string {
  const safe = (value: number | undefined) =>
    typeof value === "number" && Number.isFinite(value)
      ? Math.round(value * 100) / 100 : null;
  return JSON.stringify({
    capture: name,
    viewport: { width: safe(context.viewport.width), height: safe(context.viewport.height) },
    scroll: { x: safe(context.scroll.x), y: safe(context.scroll.y) },
    bounds: bounds ? {
      x: safe(bounds.x), y: safe(bounds.y),
      width: safe(bounds.width), height: safe(bounds.height),
    } : null,
    ...(image ? { image: { width: safe(image.width), height: safe(image.height) } } : {}),
  });
}

async function captureDocumentRegion(
  page: ScreenshotPage, region: ScreenshotLocator, context: CaptureContext, name: string,
): Promise<{ bytes: Buffer; geometry: CaptureRegion }> {
  const bounds = await region.boundingBox();
  if (!bounds || bounds.width <= 0 || bounds.height <= 0) {
    throw Error("Issue463 visual region has no positive bounds: " +
      captureGeometry(name, context, bounds));
  }
  // Never accept a section partly outside the rendered viewport. In particular
  // a 763x743 panel in a 803x600 viewport previously yielded blank pixels.
  if (bounds.x < -0.01 || bounds.y < -0.01 ||
      bounds.x + bounds.width > context.viewport.width + 0.01 ||
      bounds.y + bounds.height > context.viewport.height + 0.01) {
    throw Error("Issue463 section cannot fit in the screenshot viewport: " +
      captureGeometry(name, context, bounds));
  }
  const documentRect: Rect = {
    x: bounds.x + context.scroll.x, y: bounds.y + context.scroll.y,
    width: bounds.width, height: bounds.height,
  };
  const left = Math.floor(documentRect.x * context.dpr);
  const top = Math.floor(documentRect.y * context.dpr);
  const right = Math.ceil((documentRect.x + bounds.width) * context.dpr);
  const bottom = Math.ceil((documentRect.y + bounds.height) * context.dpr);
  const clipPixels = { left, top, width: right - left, height: bottom - top };
  // A full-page image retains the page/document origin. Crop exact measured
  // coordinates, without a color filter, masks, invented UI or re-rendering.
  const pagePng = await page.screenshot({ animations: "disabled", fullPage: true });
  const image = sharp(pagePng);
  const metadata = await image.metadata();
  if (left < 0 || top < 0 || !metadata.width || !metadata.height ||
      right > metadata.width || bottom > metadata.height) {
    throw Error("Issue463 measured document region exceeds captured pixels: " +
      captureGeometry(name, context, bounds, metadata));
  }
  const bytes = await image.extract(clipPixels).png().toBuffer();
  return {
    bytes,
    geometry: { viewport: bounds, document: documentRect, clipPixels },
  };
}

/** Candidate-only real-browser evidence, never implicit frozen acceptance. */
export async function createIssue463BrowserEvidence(target: Target) {
  if (!/^[a-f0-9]{32}$/.test(target.owner) || !/^[a-f0-9]{40}$/.test(target.candidate)) {
    throw Error("Issue463 invalid evidence owner/candidate.");
  }
  const parent = resolve(process.cwd(), "../../tmp/issue463-p7-proof");
  const directory = resolve(parent, target.owner);
  await mkdir(parent, { recursive: true });
  await mkdir(directory);
  const captures: {
    name: string; sha256: string; context: CaptureContext; region?: CaptureRegion;
  }[] = [];
  return {
    async capture(page: ScreenshotPage, name: string, region?: ScreenshotLocator) {
      if (!/^[a-z0-9-]{1,60}$/.test(name) || captures.some(item => item.name === name)) {
        throw Error("Issue463 duplicate/invalid capture identity.");
      }
      if (region) {
        // Restore every ancestor's actual scroll origin before measuring a
        // new locale/theme. Keyboard focus can otherwise place RTL y < 0.
        await region.evaluate((element) => {
          for (let node = element.parentElement; node; node = node.parentElement) {
            node.scrollTop = 0;
            node.scrollLeft = 0;
          }
          window.scrollTo(0, 0);
        });
        await region.scrollIntoViewIfNeeded();
      }
      const context = await settledIssue463CaptureContext(page);
      const snapshot = region
        ? await captureDocumentRegion(page, region, context, name)
        : { bytes: await page.screenshot({ animations: "disabled", fullPage: true }) };
      const filename = name + ".png";
      await writeFile(resolve(directory, filename), snapshot.bytes);
      captures.push({
        name, sha256: createHash("sha256").update(snapshot.bytes).digest("hex"),
        context, ...("geometry" in snapshot ? { region: snapshot.geometry } : {}),
      });
      await writeFile(resolve(directory, "manifest.json"), JSON.stringify({
        candidate: target.candidate, owner: target.owner,
        host: { platform: process.platform, arch: process.arch, node: process.version },
        synthetic: true, pixelAcceptance: false, captures,
      }, null, 2) + "\n");
    },
  };
}
