import { expect } from "vitest";

import { createIssue463BrowserEvidence } from "./issue463-browser-evidence";
import { seedIssue463Browser } from "./issue463-browser-seed";
import type { acquireIssue463BrowserTarget } from "./issue463-browser-target";
import {
  issue463FrozenVisualPeriod,
  seedIssue463VisualFixture,
} from "./issue463-browser-visual-fixture";
import { visualCapture, visualStage } from "./issue463-browser-visual-stage";

type Target = Awaited<ReturnType<typeof acquireIssue463BrowserTarget>>;
type Evidence = Awaited<ReturnType<typeof createIssue463BrowserEvidence>>;
type Locale = "ar" | "en";
type Theme = "light" | "dark";
type VisualState = { locale: Locale; theme: Theme };

interface VisualElement {
  parentElement: VisualElement | null;
  scrollTop: number;
  scrollLeft: number;
}
interface VisualLocator {
  locator(selector: string): VisualLocator;
  first(): VisualLocator;
  last(): VisualLocator;
  nth(index: number): VisualLocator;
  click(): Promise<void>;
  fill(value: string): Promise<void>;
  focus(): Promise<void>;
  waitFor(): Promise<void>;
  count(): Promise<number>;
  getByTestId(name: string): VisualLocator;
  getAttribute(name: string): Promise<string | null>;
  textContent(): Promise<string | null>;
  boundingBox(): Promise<{ x: number; y: number; width: number; height: number } | null>;
  scrollIntoViewIfNeeded(): Promise<void>;
  evaluate(fn: (element: VisualElement) => void): Promise<void>;
}
interface VisualPage {
  goto(url: string): Promise<unknown>;
  setDefaultTimeout(milliseconds: number): void;
  setViewportSize(size: { width: number; height: number }): Promise<void>;
  locator(selector: string): VisualLocator;
  getByLabel(name: string): VisualLocator;
  getByRole(role: string, options: { name: string; exact?: boolean }): VisualLocator;
  getByText(value: string, options?: { exact?: boolean }): VisualLocator;
  getByTestId(name: string): VisualLocator;
  screenshot(options: { path?: string; animations: "disabled"; fullPage: boolean }): Promise<Buffer>;
  evaluate<T>(fn: () => T | Promise<T>): Promise<T>;
  evaluate<T, A>(fn: (arg: A) => T | Promise<T>, arg: A): Promise<T>;
  waitForTimeout(milliseconds: number): Promise<void>;
  keyboard: { press(key: string): Promise<void> };
}
interface VisualContext {
  addInitScript(fn: (state: VisualState) => void, state: VisualState): Promise<void>;
  newPage(): Promise<VisualPage>;
  close(): Promise<void>;
}
export interface VisualBrowser {
  newContext(options: {
    viewport: { width: number; height: number };
    deviceScaleFactor: number;
    serviceWorkers: "block";
  }): Promise<VisualContext>;
}
declare const localStorage: {
  setItem(key: string, value: string): void;
  getItem(key: string): string | null;
};
declare const document: {
  activeElement: { id: string } | null;
  documentElement: { scrollWidth: number };
};
declare const window: { innerWidth: number };

const states: VisualState[] = [
  { locale: "ar", theme: "light" },
  { locale: "ar", theme: "dark" },
  { locale: "en", theme: "light" },
  { locale: "en", theme: "dark" },
];

async function assertVisualState(page: VisualPage, state: VisualState) {
  await expect.poll(() => page.locator("html").getAttribute("data-theme")).toBe(state.theme);
  await expect.poll(() => page.locator("html").getAttribute("dir"))
    .toBe(state.locale === "ar" ? "rtl" : "ltr");
}

async function captureFreshGuestStates(
  target: Target, browser: VisualBrowser, customerOrigin: string, evidence: Evidence,
) {
  // Each Guest access token is used by exactly one clean browser context.
  // This prevents an enrolled/consumed token being incorrectly reused.
  const guest = await seedIssue463Browser(target);
  for (const state of states) {
    const visit = await guest.completedVisit();
    const context = await browser.newContext({
      viewport: { width: 390, height: 844 }, deviceScaleFactor: 1,
      serviceWorkers: "block",
    });
    try {
      await context.addInitScript(({ locale, theme }) => {
        localStorage.setItem("vaylet_guest_locale", locale);
        localStorage.setItem("vaylet_guest_theme", theme);
      }, state);
      const page = await context.newPage();
      page.setDefaultTimeout(25_000);
      await page.goto(customerOrigin + "/#guestToken=" + visit.token);
      await page.locator("#rating-comment").waitFor();
      await assertVisualState(page, state);
      const prefix = `visual-guest-${state.locale}-${state.theme}`;
      await evidence.capture(page, prefix + "-empty");
      // A second, separately hashed, same-state screenshot exposes
      // environmental jitter instead of hiding it behind a pixel tolerance.
      await evidence.capture(page, prefix + "-empty-repeat");
      const field = page.locator("#rating-comment");
      await field.focus();
      expect(await page.evaluate(() => document.activeElement?.id)).toBe("rating-comment");
      await evidence.capture(page, prefix + "-empty-focus");
      const stars = page.locator('[role="group"] button[aria-pressed]');
      expect(await stars.count()).toBe(5);
      await stars.nth(3).click();
      expect(await stars.nth(3).getAttribute("aria-pressed")).toBe("true");
      await field.focus();
      await evidence.capture(page, prefix + "-selected-empty");
      await stars.nth(4).click();
      await field.fill("Excellent service.\nThank you!");
      await evidence.capture(page, prefix + "-selected-multiline");
      if (state.locale === "ar" && state.theme === "dark") {
        // Exact historical long-text test string, from frozen verify.cjs.
        await field.fill("نص طويل ".repeat(80) + "x".repeat(200));
      }
      if ((state.locale === "ar" && state.theme === "dark") ||
          (state.locale === "en" && state.theme === "light")) {
        for (const width of [320, 390, 768, 1280, 1440]) {
          await page.setViewportSize({ width, height: 844 });
          expect(await page.evaluate(() =>
            document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
          await evidence.capture(page, prefix + "-width-" + width);
        }
        if (state.locale === "ar") {
          await page.setViewportSize({ width: 390, height: 420 });
          await field.focus();
          await evidence.capture(page, prefix + "-reduced-viewport");
          // This is not a physical mobile keyboard capture.
          await page.setViewportSize({ width: 390, height: 844 });
        }
        if (state.locale === "en") {
          await page.setViewportSize({ width: 390, height: 844 });
        }
      }
      if (state.locale === "en" && state.theme === "light") {
        // Actual scoped Guest POST and displayed saved outcome, not a
        // mocked button state. This disposable visual tenant is isolated
        // from the preceding P7 functional/E2E tenant.
        await page.getByRole("button", { name: "Submit rating", exact: true }).click();
        await page.getByText("Thanks for your feedback.", { exact: true }).waitFor();
        await evidence.capture(page, prefix + "-saved");
      }
    } finally {
      await context.close();
    }
  }
}

async function captureFreshDashboardStates(
  target: Target, browser: VisualBrowser, dashboardOrigin: string, evidence: Evidence,
) {
  const fixture = await seedIssue463VisualFixture(target);
  await visualStage("COHORT_PREPARE", () => fixture.prepareDashboardCohort());
  const context = await visualStage("DASHBOARD_CONTEXT", () => browser.newContext({
    // Expanded real feedback may extend beyond a 1200px high authenticated
    // shell at width 803. Never hide clipping in the screenshot comparator.
    viewport: { width: 803, height: 2200 }, deviceScaleFactor: 1,
    serviceWorkers: "block",
  }));
  try {
    await visualStage("DASHBOARD_INIT", () => context.addInitScript(({ locale, theme }) => {
      if (localStorage.getItem("vaylet_dashboard_locale") === null) {
        localStorage.setItem("vaylet_dashboard_locale", locale);
      }
      if (localStorage.getItem("vaylet_dashboard_theme") === null) {
        localStorage.setItem("vaylet_dashboard_theme", theme);
      }
    }, { locale: "en", theme: "light" }));
    const page = await visualStage("DASHBOARD_PAGE", () => context.newPage());
    page.setDefaultTimeout(25_000);
    const url = `${dashboardOrigin}/analytics?from=${issue463FrozenVisualPeriod.from}&to=${issue463FrozenVisualPeriod.to}`;
    await visualStage("LOGIN_ROUTE", () => page.goto(url));
    await visualStage("LOGIN_SUBMIT", async () => {
      await page.getByLabel("Email").fill(fixture.email);
      await page.getByLabel("Password").fill(fixture.password);
      await page.getByRole("button", { name: "Sign in" }).click();
    });
    const organizations = page.locator('section[data-authority="LOCATION_MANAGER"] button');
    await visualStage("SCOPE_ORGANIZATION", async () => {
      await organizations.first().waitFor();
      expect(await organizations.count()).toBe(1);
      await organizations.first().click();
    });
    const locations = page.locator('section[aria-label="Locations"] button');
    await visualStage("SCOPE_LOCATION", async () => {
      await locations.first().waitFor();
      expect(await locations.count()).toBe(1);
      await locations.first().click();
    });
    await visualStage("FEEDBACK_INITIAL", () =>
      page.getByTestId("customer-feedback-section").waitFor());
    for (const state of states) {
      console.info(`P7_VISUAL_STATE ${state.locale}-${state.theme}`);
      // Persist preferences, then navigate a fresh page. No in-place event
      // switching or cached colors/fonts from the preceding locale/theme.
      await page.evaluate(({ locale, theme }) => {
        localStorage.setItem("vaylet_dashboard_locale", locale);
        localStorage.setItem("vaylet_dashboard_theme", theme);
      }, state);
      await visualStage("PERIOD_NAVIGATE", () => page.goto(url));
      const section = page.getByTestId("customer-feedback-section");
      await visualStage("PERIOD_READY", async () => {
        await section.waitFor();
        await assertVisualState(page, state);
        await expect.poll(() => section.getByTestId("feedback-avg").textContent()).toBe("5.00");
        await expect.poll(() => section.getByTestId("feedback-sample-count").textContent()).toBe("4");
        await expect.poll(() => section.getByTestId("feedback-eligible-count").textContent()).toBe("5");
      });
      const recent = section.locator('[data-testid="feedback-recent-list"] [role="listitem"]');
      const disclosure = section.locator("button[aria-expanded][aria-controls]");
      await visualStage("STATE_ASSERTIONS", async () => {
        await expect.poll(() => recent.count()).toBe(4);
        await expect.poll(() => disclosure.count()).toBe(2);
        await expect.poll(() => disclosure.first().getAttribute("aria-expanded")).toBe("false");
        await expect.poll(() => disclosure.last().getAttribute("aria-expanded")).toBe("false");
      });
      const prefix = `visual-dashboard-${state.locale}-${state.theme}`;
      await evidence.capture(page, prefix + "-page-collapsed");
      await evidence.capture(page, prefix + "-section-collapsed", section);
      await evidence.capture(page, prefix + "-section-collapsed-repeat", section);
      await disclosure.first().focus();
      await evidence.capture(page, prefix + "-section-keyboard-focus", section);
      await page.keyboard.press("Enter");
      await expect.poll(() => disclosure.first().getAttribute("aria-expanded")).toBe("true");
      await expect.poll(() => disclosure.last().getAttribute("aria-expanded")).toBe("false");
      await evidence.capture(page, prefix + "-page-expanded");
      await evidence.capture(page, prefix + "-section-expanded", section);
      await evidence.capture(page, prefix + "-section-expanded-repeat", section);
      await disclosure.last().click();
      await expect.poll(() => disclosure.first().getAttribute("aria-expanded")).toBe("false");
      await expect.poll(() => disclosure.last().getAttribute("aria-expanded")).toBe("true");
      await evidence.capture(page, prefix + "-section-second-expanded", section);
      await disclosure.last().click();
      await expect.poll(() => disclosure.last().getAttribute("aria-expanded")).toBe("false");
      await evidence.capture(page, prefix + "-section-collapsed-after-second", section);

      if ((state.locale === "ar" && state.theme === "dark") ||
          (state.locale === "en" && state.theme === "light")) {
        for (const width of [320, 390, 768, 803, 1440]) {
          // The full section is longer at 320px. Increase only viewport
          // height so its real geometry is captured without a hidden crop.
          await page.setViewportSize({ width, height: 2200 });
          await evidence.capture(page, prefix + "-width-" + width + "-page-collapsed");
          await evidence.capture(page, prefix + "-width-" + width + "-section-collapsed", section);
          if (width === 320 && state.locale === "ar") {
            await disclosure.last().click();
            await expect.poll(() => disclosure.last().getAttribute("aria-expanded")).toBe("true");
            await evidence.capture(page, prefix + "-width-320-section-second-expanded", section);
            await disclosure.last().click();
            await expect.poll(() => disclosure.last().getAttribute("aria-expanded")).toBe("false");
          }
        }
        await page.setViewportSize({ width: 803, height: 2200 });
      }
    }
  } finally {
    await context.close();
  }
}

/**
 * Independent synthetic visual lane after the real Guest/Manager E2E receipts.
 * Never claims byte-identical frozen screenshots: archived static VISIT- IDs
 * are incompatible with production SHA256(UUID) pseudoreferences, and the
 * frozen Guest prototype lacks the real effective-branding projection.
 */
export async function captureIssue463FrozenVisualLane(
  target: Target, browser: VisualBrowser,
  apps: { customerOrigin: string; dashboardOrigin: string }, evidence: Evidence,
) {
  const namedEvidence: Evidence = {
    capture: (page, name, region) => visualCapture(name,
      () => evidence.capture(page, name, region)),
  };
  await captureFreshGuestStates(target, browser, apps.customerOrigin, namedEvidence);
  await captureFreshDashboardStates(target, browser, apps.dashboardOrigin, namedEvidence);
}
