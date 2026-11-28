import "reflect-metadata";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import { NestFactory } from "@nestjs/core";
import { describe, expect, it } from "vitest";
import {
  OPERATION_OBSERVER, type OperationObserver,
} from "../src/common/observability/operation-observability";
import { acquireIssue463BrowserTarget } from "./issue463-browser-target";
import { seedIssue463Browser } from "./issue463-browser-seed";
import { startIssue463BrowserProxy } from "./issue463-browser-proxy.mjs";
import { startIssue463BrowserApps, unusedIssue463Port } from "./issue463-browser-apps";
import { verifyIssue463RatingReads } from "./issue463-browser-rating-reads";
import { verifyIssue463HttpBoundaries } from "./issue463-browser-http-boundaries";
import { verifyIssue463FinalizeRollback } from "./issue463-browser-finalize-rollback";
import { verifyIssue463HttpMixedCredentialRaces } from "./issue463-browser-mixed-http-races";
import { verifyIssue463MountedTransportBoundaries } from "./issue463-browser-mounted-transport";
import { verifyIssue463MountedObserverPrivacy } from "./issue463-browser-observer-proof";
import { verifyIssue463NoPrivateBrowserPersistence } from "./issue463-browser-private-persistence";
import { issue463DashboardDiagnostic } from "./issue463-dashboard-diagnostic";
import { verifyIssue463GuestRetries } from "./issue463-browser-submission-reads";
import { verifyIssue463LedgerSql } from "./issue463-browser-ledger-proof";
import { createIssue463BrowserEvidence } from "./issue463-browser-evidence";
import { captureIssue463FrozenVisualLane } from "./issue463-browser-visual-capture";

// These browser-only globals exist in Playwright page.evaluate callbacks.
// Keep declarations module-local so the Node API does not acquire DOM Fetch overloads.
declare const document: { readonly fonts: { readonly ready: Promise<unknown> };
  readonly documentElement: { readonly scrollWidth: number } };
declare const innerWidth: number;
declare function dispatchEvent(event: Event): boolean;

const requireDashboard = createRequire(resolve(process.cwd(), "../dashboard/package.json"));
const enabled = process.env.ISSUE463_BROWSER_QA === "I_OWN_DISPOSABLE_463";

describe.runIf(enabled)("Issue463 owned production browser proof", () => {
  it("persists real Guest text, discloses it through real Manager UI, and never retries a lost commit", async () => {
    const target = await acquireIssue463BrowserTarget();
    try {
      console.info("P7_MILESTONE TARGET_ATTESTED");
      const evidence = await createIssue463BrowserEvidence(target);
      const fixture = await seedIssue463Browser(target);
      const first = await fixture.completedVisit();
      const legacy = await fixture.completedVisit();
      const deniedFixture = await seedIssue463Browser(target, false);
      const denied = await deniedFixture.completedVisit();
      const second = await fixture.completedVisit();
      const lost = await fixture.completedVisit();
      const customerPort = await unusedIssue463Port();
      const dashboardPort = await unusedIssue463Port();
      process.env.GUEST_BROWSER_SESSION_ENROLLMENT_ENABLED = "true";
      process.env.GUEST_AUTH_ALLOWED_ORIGINS = `http://127.0.0.1:${customerPort}`;
      process.env.STAFF_AUTH_ALLOWED_ORIGINS = `http://127.0.0.1:${dashboardPort}`;
      process.env.ANTI_ABUSE_TRUSTED_PROXY_CIDRS = "";
      const { AppModule } = await import("../src/app.module");
      const app = await NestFactory.create(AppModule, {
        logger: false, abortOnError: false, rawBody: true, forceCloseConnections: true,
      });
      const observer = app.get<OperationObserver>(OPERATION_OBSERVER);
      try {
        await app.listen(0,"127.0.0.1");
        const address = app.getHttpServer().address() as {port:number};
        const apiOrigin = `http://127.0.0.1:${address.port}`;
        expect((await fetch(apiOrigin + "/health/ready", {
          signal: AbortSignal.timeout(5_000),
        })).status).toBe(200);
        console.info("P7_MILESTONE API_READY");
        const proxy = await startIssue463BrowserProxy(apiOrigin);
        try {
          async function bearerRate(token: string, body: object) {
            return fetch(proxy.origin + "/v1/guest/session/rating", {
              method: "POST",
              headers: { authorization: "Bearer " + token, "content-type": "application/json" },
              body: JSON.stringify(body),
              signal: AbortSignal.timeout(10_000),
            });
          }
          const legacyResponse = await bearerRate(legacy.token, { rating: 4 });
          expect(legacyResponse.status).toBe(200);
          const legacyBody = await legacyResponse.json() as Record<string, unknown>;
          expect(Object.keys(legacyBody).sort()).toEqual(["ratedAt","rating","valetSessionId"]);
          expect(legacyBody).toMatchObject({ rating: 4, valetSessionId: legacy.id });
          expect((await bearerRate(legacy.token, { rating: 4 })).status).toBe(200);
          expect((await bearerRate(legacy.token, { rating: 5 })).status).toBe(409);
          const legacyRows = await target.client.query(`SELECT r.rating,c.comment_text,c.state
            FROM guest_ratings r LEFT JOIN guest_rating_comments c ON
            c.organization_id=r.organization_id AND c.location_id=r.location_id AND c.valet_session_id=r.valet_session_id
            WHERE r.organization_id=$1 AND r.location_id=$2 AND r.valet_session_id=$3`,
            [fixture.organizationId,fixture.locationId,legacy.id]);
          expect(legacyRows.rows).toEqual([{rating:4,comment_text:null,state:null}]);
          console.info("P7_MILESTONE LEGACY_ABI");
          const rejected = await bearerRate(denied.token, {
            rating: 5, expectedValetSessionId: denied.id, comment: "Synthetic denied notice proof.",
          });
          expect(rejected.status).toBe(400);
          expect(await rejected.json()).toMatchObject({code:"REQUEST_INVALID"});
          const deniedRows = await target.client.query(`SELECT
            (SELECT count(*)::integer FROM guest_ratings WHERE valet_session_id=$1) AS ratings,
            (SELECT count(*)::integer FROM guest_rating_comments WHERE valet_session_id=$1) AS comments`, [denied.id]);
          expect(deniedRows.rows).toEqual([{ratings:0,comments:0}]);
          console.info("P7_MILESTONE NOTICE_DENIED");
          await verifyIssue463GuestRetries(target, proxy.origin);
          await verifyIssue463HttpBoundaries(target, proxy.origin);
          await verifyIssue463MountedObserverPrivacy(
            observer, "ISSUE463_PRIVATE_HTTP_SENTINEL",
            () => verifyIssue463MountedTransportBoundaries(target, apiOrigin),
          );
          await verifyIssue463HttpMixedCredentialRaces(target, apiOrigin, `http://127.0.0.1:${customerPort}`);
          await verifyIssue463FinalizeRollback(app, target, apiOrigin, `http://127.0.0.1:${customerPort}`);
          console.info("P7_MILESTONE RETRIES_VERIFIED");
          await verifyIssue463LedgerSql(target, proxy.origin);
          console.info("P7_MILESTONE LEDGER_SQL_RECONCILED");
          const apps = await startIssue463BrowserApps(proxy.origin,customerPort,dashboardPort);
          console.info("P7_MILESTONE APPS_READY");
          try {
            const { chromium } = requireDashboard("@playwright/test");
            const browser = await chromium.launch({headless:true});
            try {
              const comment = "Issue463 synthetic browser proof: exact text.";
              async function rate(visit: typeof first, text: string | null, drop = false) {
                const context = await browser.newContext({viewport:{width:390,height:844},serviceWorkers:"block"});
                try {
                  await context.addInitScript(() => localStorage.setItem("vaylet_guest_locale","en"));
                  const page = await context.newPage();
                  page.setDefaultTimeout(25_000);
                  await page.goto(`${apps.customerOrigin}/#guestToken=${visit.token}`);
                  const rating = page.getByRole("group",{name:"Rate your experience"});
                  await rating.waitFor();
                  if (visit.id === first.id) {
                    for (const locale of ["ar","en"]) {
                      for (const theme of ["dark","light"]) {
                        await page.evaluate(({locale,theme}: {locale:string;theme:string}) => {
                          localStorage.setItem("vaylet_guest_locale",locale);
                          localStorage.setItem("vaylet_guest_theme",theme);
                          dispatchEvent(new Event("vaylet_locale_change"));
                          dispatchEvent(new Event("vaylet_theme_change"));
                        },{locale,theme});
                        await expect.poll(() => page.locator("html").getAttribute("dir")).toBe(locale==="ar"?"rtl":"ltr");
                        await expect.poll(() => page.locator("html").getAttribute("data-theme")).toBe(theme);
                        await page.evaluate(() => document.fonts.ready);
                        await evidence.capture(page,"guest-"+locale+"-"+theme+"-empty");
                      }
                    }
                    for (const width of [320,390,1280,1440]) {
                      await page.setViewportSize({width,height:844});
                      await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
                      await evidence.capture(page,"guest-en-light-width-"+width);
                    }
                    await page.setViewportSize({width:390,height:420});
                    await page.locator("#rating-comment").focus();
                    await evidence.capture(page,"guest-en-light-keyboard-reduced-viewport");
                    await page.setViewportSize({width:390,height:844});
                  }
                  await rating.getByRole("button",{name:"5 stars",exact:true}).click();
                  if (text !== null) await page.locator("#rating-comment").fill(text);
                  if (visit.id === first.id) {
                    await evidence.capture(page, "guest-en-light-populated");
                    await page.locator("#rating-comment").fill("Excellent service.\nThank you!");
                    await evidence.capture(page, "guest-en-light-multiline");
                    await page.locator("#rating-comment").fill(text ?? "");
                  }
                  const before = proxy.observations();
                  if (drop) proxy.armLostRatingResponse();
                  await page.getByRole("button",{name:"Submit rating",exact:true}).click();
                  await page.getByText(drop ? /We cannot confirm whether your rating was recorded/ : "Thanks for your feedback.",{exact:!drop}).waitFor();
                  if (text !== null) {
                    await verifyIssue463NoPrivateBrowserPersistence(page, text);
                  }
                  if (drop) {
                    expect(proxy.observations().droppedSuccessfulResponses).toBe(before.droppedSuccessfulResponses+1);
                    await page.waitForTimeout(2500);
                  }
                  expect(proxy.observations().ratingPosts).toBe(before.ratingPosts+1);
                  const persisted = await target.client.query(`SELECT r.rating,c.comment_text,c.state
                    FROM guest_ratings r LEFT JOIN guest_rating_comments c ON
                    c.organization_id=r.organization_id AND c.location_id=r.location_id AND c.valet_session_id=r.valet_session_id
                    WHERE r.organization_id=$1 AND r.location_id=$2 AND r.valet_session_id=$3`,
                    [fixture.organizationId,fixture.locationId,visit.id]);
                  expect(persisted.rows).toEqual([{rating:5,comment_text:text,state:text===null?null:"PRESENT"}]);
                } finally { await context.close(); }
              }
              await verifyIssue463MountedObserverPrivacy(
                observer, comment, () => rate(first,comment),
              );
              await rate(second,null);
              await rate(lost,"Issue463 synthetic lost-response proof.",true);
              console.info("P7_MILESTONE GUEST_COMMITTED");
              const dashboardDiagnostic = issue463DashboardDiagnostic();
              dashboardDiagnostic.mark("CONTEXT");
              try {
              const context = await browser.newContext({viewport:{width:1440,height:900},serviceWorkers:"block"});
              try {
                await context.addInitScript(() => localStorage.setItem("vaylet_dashboard_locale","en"));
                const page = await context.newPage();
                page.setDefaultTimeout(25_000);
                dashboardDiagnostic.mark("ROUTE");
                await page.goto(apps.dashboardOrigin+"/analytics?preset=LAST_30_DAYS");
                dashboardDiagnostic.mark("LOGIN");
                await page.getByLabel("Email").fill(fixture.email);
                await page.getByLabel("Password").fill(fixture.password);
                await page.getByRole("button",{name:"Sign in"}).click();
                dashboardDiagnostic.mark("ORGANIZATION");
                const organizations = page.locator('section[data-authority="LOCATION_MANAGER"] button');
                await organizations.first().waitFor();
                expect(await organizations.count()).toBe(1);
                await organizations.first().click();
                dashboardDiagnostic.mark("LOCATION");
                const locations = page.locator('section[aria-label="Locations"] button');
                await locations.first().waitFor();
                expect(await locations.count()).toBe(1);
                await locations.first().click();
                dashboardDiagnostic.mark("FEEDBACK");
                const feedback = page.getByTestId("customer-feedback-section");
                await feedback.waitFor();
                const toggles = feedback.getByRole("button",{name:/View comment for/});
                await expect.poll(() => toggles.count()).toBe(2);
                await evidence.capture(page, "dashboard-en-light-collapsed");
                dashboardDiagnostic.mark("COMMENT_DISCLOSURE");
                const names = await toggles.all();
                let found = false;
                for (const toggle of names) {
                  await toggle.click();
                  if (await feedback.getByText(comment,{exact:true}).isVisible()) {
                    found = true;
                    await evidence.capture(page, "dashboard-en-light-expanded");
                    expect(await toggle.getAttribute("aria-expanded")).toBe("true");
                    await toggle.click();
                    expect(await feedback.getByText(comment,{exact:true}).isVisible()).toBe(false);
                    break;
                  }
                }
                expect(found).toBe(true);
                dashboardDiagnostic.mark("PERSISTENCE");
                await verifyIssue463NoPrivateBrowserPersistence(page, comment);
                dashboardDiagnostic.mark("VISUAL");
                // The real feedback section must fit before any document-crop
                // evidence; 900px previously clipped 770px RTL sections.
                await page.setViewportSize({width:1440,height:1200});
                for (const locale of ["ar","en"]) {
                  for (const theme of ["dark","light"]) {
                    await page.evaluate(({locale,theme}: {locale:string;theme:string}) => {
                      localStorage.setItem("vaylet_dashboard_locale",locale);
                      localStorage.setItem("vaylet_dashboard_theme",theme);
                      dispatchEvent(new Event("vaylet-dashboard-locale-change"));
                      dispatchEvent(new Event("vaylet-dashboard-theme-change"));
                    },{locale,theme});
                    await expect.poll(() => page.locator("html").getAttribute("dir")).toBe(locale==="ar"?"rtl":"ltr");
                    await expect.poll(() => page.locator("html").getAttribute("data-theme")).toBe(theme);
                    const disclosures = feedback.locator('button[aria-expanded][aria-controls]');
                    await expect.poll(() => disclosures.count()).toBe(2);
                    if (!(locale==="en" && theme==="light")) {
                      await evidence.capture(page,"dashboard-"+locale+"-"+theme+"-collapsed");
                    }
                    await disclosures.first().focus();
                    await page.keyboard.press("Enter");
                    await expect.poll(() => disclosures.first().getAttribute("aria-expanded")).toBe("true");
                    await evidence.capture(page,"dashboard-"+locale+"-"+theme+"-keyboard-expanded");
                    await evidence.capture(page,"dashboard-"+locale+"-"+theme+"-section-expanded",feedback);
                    await page.keyboard.press("Enter");
                    await expect.poll(() => disclosures.first().getAttribute("aria-expanded")).toBe("false");
                  }
                }
                // Keep the canonical 803px CSS width; the expanded section
                // extends below a 1200px viewport after opening a comment.
                // The capture helper rejects off-viewport regions rather
                // than silently producing blank/clipped image evidence.
                await page.setViewportSize({width:803,height:2200});
                await evidence.capture(page,"dashboard-en-light-viewport-803");
                const narrowDisclosures = feedback.locator('button[aria-expanded][aria-controls]');
                await expect.poll(() => narrowDisclosures.count()).toBe(2);
                await narrowDisclosures.first().focus();
                await page.keyboard.press("Enter");
                await expect.poll(() => narrowDisclosures.first().getAttribute("aria-expanded")).toBe("true");
                await evidence.capture(page,"dashboard-en-light-section-803-expanded",feedback);
                await page.keyboard.press("Enter");
                await expect.poll(() => narrowDisclosures.first().getAttribute("aria-expanded")).toBe("false");
                for (const width of [320,390,768,1440]) {
                  await page.setViewportSize({width,height:900});
                  await evidence.capture(page,"dashboard-en-light-width-"+width);
                }
                console.info("P7_MILESTONE DASHBOARD_DISCLOSED");
              } finally { await context.close(); }
              } catch (error) { throw dashboardDiagnostic.failure(error); }
              await verifyIssue463RatingReads(target, proxy.origin, apps.dashboardOrigin, fixture, deniedFixture, comment);
              console.info("P7_MILESTONE READ_SCOPE_PARITY");
              // Separate visual tenant and captures follow the completed real
              // HTTP/E2E assertions; they cannot change the functional cohort.
              await captureIssue463FrozenVisualLane(target, browser, apps, evidence);
            } finally { await browser.close(); }
          } finally { await apps.close(); }
        } finally { await proxy.close(); }
      } finally { await app.close(); }
    } finally { await target.close(); }
  }, 900_000);
});
