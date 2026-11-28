/** Browser metadata for honest, unmasked frozen-UI comparison. */
export interface CaptureContext {
  locale: string;
  theme: string | null;
  direction: string;
  browserPlatform: string;
  dpr: number;
  viewport: { width: number; height: number };
  document: { width: number; height: number };
  scroll: { x: number; y: number };
  scrollAncestors: { tag: string; top: number; left: number; height: number }[];
  fontFamily: string;
  fontStatus: string;
  loadedFaces: { family: string; weight: string; style: string }[];
  fontStacks: { heading: string; content: string };
  layoutBoxes: Record<string, { x: number; y: number; width: number; height: number }>;
  tokens: Record<string, string>;
  browser: string;
}

export interface ContextPage {
  evaluate<T>(fn: () => T | Promise<T>): Promise<T>;
  waitForTimeout(milliseconds: number): Promise<void>;
}

interface BrowserElement {
  tagName: string;
  parentElement: BrowserElement | null;
  scrollHeight: number;
  clientHeight: number;
  scrollTop: number;
  scrollLeft: number;
  getBoundingClientRect(): {
    left: number; top: number; width: number; height: number;
  };
}
interface BrowserRoot extends BrowserElement {
  lang: string;
  dir: string;
  scrollWidth: number;
  getAttribute(name: string): string | null;
}
interface BrowserFace {
  family: string;
  weight: string;
  style: string;
  status: string;
}
declare const document: {
  fonts: {
    ready: Promise<unknown>;
    status: string;
    forEach(callback: (face: BrowserFace) => void): void;
  };
  documentElement: BrowserRoot;
  body: BrowserElement;
  querySelector(selector: string): BrowserElement | null;
};
declare const window: {
  innerWidth: number;
  innerHeight: number;
  devicePixelRatio: number;
  scrollX: number;
  scrollY: number;
};
declare const navigator: { userAgent: string; platform: string };
declare function requestAnimationFrame(callback: () => void): number;
declare function getComputedStyle(element: BrowserElement): {
  fontFamily: string;
  getPropertyValue(name: string): string;
};

export async function settledIssue463CaptureContext(page: ContextPage): Promise<CaptureContext> {
  await page.evaluate(async () => {
    await document.fonts.ready;
    await new Promise<void>((resolve) => {
      requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
    });
  });
  // Matches the fixed frozen prototype stabilization interval.
  await page.waitForTimeout(300);
  return page.evaluate(() => {
    const tokenNames = [
      "--v-bg", "--v-surface", "--v-text", "--v-border", "--v-blue",
      "--brand-primary", "--brand-on-primary", "--brand-boundary",
      "--brand-button-fill", "--f1-border", "--f1-surface", "--f1-text",
      "--f1-track", "--analytics-control-bg",
    ];
    const selected = document.querySelector("#rating-comment") ??
      document.querySelector('[data-testid="customer-feedback-section"]') ?? document.body;
    const heading = document.querySelector("main h2") ??
      document.querySelector("#feedback-heading") ?? document.body;
    const loadedFaces: CaptureContext["loadedFaces"] = [];
    document.fonts.forEach((face) => {
      if (face.status === "loaded") {
        loadedFaces.push({ family: face.family, weight: face.weight, style: face.style });
      }
    });
    loadedFaces.sort((a, b) =>
      [a.family, a.weight, a.style].join("|").localeCompare(
        [b.family, b.weight, b.style].join("|")));
    const scrollAncestors: CaptureContext["scrollAncestors"] = [];
    for (let parent = selected.parentElement; parent; parent = parent.parentElement) {
      if (parent.scrollHeight > parent.clientHeight && parent.clientHeight > 0) {
        scrollAncestors.push({
          tag: parent.tagName, top: parent.scrollTop,
          left: parent.scrollLeft, height: parent.scrollHeight,
        });
      }
    }
    const style = getComputedStyle(selected);
    const layoutBoxes: CaptureContext["layoutBoxes"] = {};
    for (const [label, selector] of [
      ["heading", "main h2"],
      ["guest-stars", '[role="group"][aria-label]'],
      ["guest-comment", "#rating-comment"],
      ["feedback-heading", "#feedback-heading"],
      ["feedback-section", '[data-testid="customer-feedback-section"]'],
      ["feedback-recent", '[data-testid="feedback-recent-list"]'],
    ] as const) {
      const node = document.querySelector(selector);
      if (!node) continue;
      const box = node.getBoundingClientRect();
      layoutBoxes[label] = {
        x: box.left + window.scrollX, y: box.top + window.scrollY,
        width: box.width, height: box.height,
      };
    }
    return {
      locale: document.documentElement.lang,
      theme: document.documentElement.getAttribute("data-theme"),
      direction: document.documentElement.dir,
      browserPlatform: navigator.platform,
      dpr: window.devicePixelRatio,
      viewport: { width: window.innerWidth, height: window.innerHeight },
      document: {
        width: document.documentElement.scrollWidth,
        height: document.documentElement.scrollHeight,
      },
      scroll: { x: window.scrollX, y: window.scrollY },
      scrollAncestors,
      fontFamily: getComputedStyle(document.body).fontFamily,
      fontStatus: document.fonts.status,
      loadedFaces,
      fontStacks: {
        heading: getComputedStyle(heading).fontFamily, content: style.fontFamily,
      },
      layoutBoxes,
      tokens: Object.fromEntries(tokenNames.map((name) => [name, style.getPropertyValue(name).trim()])),
      browser: navigator.userAgent,
    };
  });
}
