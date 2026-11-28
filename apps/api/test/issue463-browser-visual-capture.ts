import { expect } from "vitest";

import { createIssue463BrowserEvidence } from "./issue463-browser-evidence";
import { seedIssue463Browser } from "./issue463-browser-seed";
import type { acquireIssue463BrowserTarget } from "./issue463-browser-target";
import {
  issue463FrozenVisualPeriod,
  seedIssue463VisualFixture,
} from "./issue463-browser-visual-fixture";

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
  locator(selector: string): VisualLocator;
  getByLabel(name: string): VisualLocator;
  getByRole(role: string, options: { name: string }): VisualLocator;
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
      await evidence.capture(page,
        `visual-guest-${state.locale}-${state.theme}-empty`);
    } finally {
      await context.close();
    }
  }
}

async function captureFreshDashboardStates(
  target: Target, browser: VisualBrowser, dashboardOrigin: string, evidence: Evidence,
) {
  const fixture = await seedIssue463VisualFixture(target);
  await fixture.prepareDashboardCohort();
  const context = await browser.newContext({
    // A whole 742px feedback section must fit below the real Analytics header.
    viewport: { width: 803, height: 1200 }, deviceScaleFactor: 1,
    serviceWorkers: "block",
  });
  try {
    await context.addInitScript(({ locale, theme }) => {
      if (localStorage.getItem("vaylet_dashboard_locale") === null) {
        localStorage.setItem("vaylet_dashboard_locale", locale);
      }
      if (localStorage.getItem("vaylet_dashboard_theme") === null) {
        localStorage.setItem("vaylet_dashboard_theme", theme);
      }
    }, { locale: "en", theme: "light" });
    const page = await context.newPage();
    page.setDefaultTimeout(25_000);
    const url = `${dashboardOrigin}/analytics?from=${issue463FrozenVisualPeriod.from}&to=${issue463FrozenVisualPeriod.to}`;
    await page.goto(url);
    await page.getByLabel("Email").fill(fixture.email);
    await page.getByLabel("Password").fill(fixture.password);
    await page.getByRole("button", { name: "Sign in" }).click();
    const organizations = page.locator('section[data-authority="LOCATION_MANAGER"] button');
    await organizations.first().waitFor();
    expect(await organizations.count()).toBe(1);
    await organizations.first().click();
    const locations = page.locator('section[aria-label="Locations"] button');
    await locations.first().waitFor();
    expect(await locations.count()).toBe(1);
    await locations.first().click();
    await page.getByTestId("customer-feedback-section").waitFor();
    for (const state of states) {
      // Persist preferences, then navigate a fresh page. No in-place event
      // switching or cached colors/fonts from the preceding locale/theme.
      await page.evaluate(({ locale, theme }) => {
        localStorage.setItem("vaylet_dashboard_locale", locale);
        localStorage.setItem("vaylet_dashboard_theme", theme);
      }, state);
      await page.goto(url);
      const section = page.getByTestId("customer-feedback-section");
      await section.waitFor();
      await assertVisualState(page, state);
      await expect.poll(() => section.getByTestId("feedback-avg").textContent()).toBe("5.00");
      await expect.poll(() => section.getByTestId("feedback-sample-count").textContent()).toBe("4");
      await expect.poll(() => section.getByTestId("feedback-eligible-count").textContent()).toBe("5");
      const recent = section.locator('[data-testid="feedback-recent-list"] [role="listitem"]');
      await expect.poll(() => recent.count()).toBe(4);
      const disclosure = section.locator("button[aria-expanded][aria-controls]");
      await expect.poll(() => disclosure.count()).toBe(2);
      await disclosure.first().focus();
      await page.keyboard.press("Enter");
      await expect.poll(() => disclosure.first().getAttribute("aria-expanded")).toBe("true");
      await evidence.capture(page,
        `visual-dashboard-${state.locale}-${state.theme}-page-expanded`);
      await evidence.capture(page,
        `visual-dashboard-${state.locale}-${state.theme}-section-expanded`, section);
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
  await captureFreshGuestStates(target, browser, apps.customerOrigin, evidence);
  await captureFreshDashboardStates(target, browser, apps.dashboardOrigin, evidence);
}
