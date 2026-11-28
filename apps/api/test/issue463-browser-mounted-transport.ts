import { request as httpRequest } from "node:http";
import { expect } from "vitest";

import {
  GUEST_BROWSER_CSRF_HEADER,
  GUEST_BROWSER_CSRF_VALUE,
} from "@valet/contracts";
import {
  GUEST_BROWSER_COOKIE,
  GUEST_ENROLLMENT_COOKIE,
} from "../src/modules/guest-access/guest-browser-transport";
import type { acquireIssue463BrowserTarget } from "./issue463-browser-target";
import { seedIssue463Browser } from "./issue463-browser-seed";

type Target = Awaited<ReturnType<typeof acquireIssue463BrowserTarget>>;

const path = "/v1/guest/session/rating";
const sentinel = "ISSUE463_PRIVATE_HTTP_SENTINEL";
const encode = (body: unknown) => Buffer.from(JSON.stringify(body), "utf8");

interface Result {
  readonly status: number;
  readonly body: Record<string, unknown>;
  readonly raw: string;
  readonly headers: Headers;
}

/** Direct AppModule HTTP request: preserves duplicate wire headers the P7 proxy normalizes. */
async function rawRating(apiOrigin: string, bytes: Buffer, additional: string[]): Promise<Result> {
  const url = new URL(apiOrigin);
  if (url.protocol !== "http:" || url.hostname !== "127.0.0.1" ||
      !url.port || url.pathname !== "/" || url.search || url.hash) {
    throw new Error("Issue463 mounted HTTP requires attested loopback API origin.");
  }
  return new Promise((resolve, reject) => {
    const req = httpRequest({
      host: url.hostname,
      port: Number(url.port),
      path,
      method: "POST",
      headers: [
        "Host", url.host,
        "Content-Length", String(bytes.length),
        ...additional,
      ],
      signal: AbortSignal.timeout(10_000),
    }, (response) => {
      const chunks: Buffer[] = [];
      response.on("data", (chunk: Buffer) => chunks.push(chunk));
      response.on("error", reject);
      response.on("end", () => {
        const raw = Buffer.concat(chunks).toString("utf8");
        let body: Record<string, unknown> = {};
        try { body = JSON.parse(raw) as Record<string, unknown>; }
        catch { /* Preserve the raw response for safe transport failure assertions. */ }
        resolve({
          status: response.statusCode ?? 0,
          raw,
          body,
          headers: new Headers(Object.entries(response.headers)
            .filter((entry): entry is [string, string] => typeof entry[1] === "string")),
        });
      });
    });
    req.on("error", reject);
    req.end(bytes);
  });
}

function expectSafe(result: Result, code: string, status: number): void {
  expect(result.status).toBe(status);
  expect(result.body.code).toBe(code);
  expect(result.headers.get("cache-control")).toBe("no-store");
  expect(result.headers.get("pragma")).toBe("no-cache");
  expect(result.raw).not.toContain(sentinel);
  expect(Array.from(result.headers.values()).join(" ")).not.toContain(sentinel);
  expect(result.raw).not.toContain("PayloadTooLargeError");
  expect(result.raw).not.toContain("SyntaxError");
  expect(result.raw).not.toContain("\ufffd");
}

function expectNoStore(headers: Headers): void {
  expect(headers.get("cache-control")).toBe("no-store");
  expect(headers.get("pragma")).toBe("no-cache");
}

function cookieFrom(response: Response, name: string): string {
  const value = response.headers.getSetCookie()
    .map((header) => header.split(";", 1)[0] ?? "")
    .find((header) => header.startsWith(name + "="));
  if (!value) throw new Error("Issue463 real browser enrollment cookie absent: " + name);
  return value;
}

export async function browserCookie(apiOrigin: string, token: string, origin: string): Promise<string> {
  const mutation = {
    origin,
    [GUEST_BROWSER_CSRF_HEADER]: GUEST_BROWSER_CSRF_VALUE,
    "content-type": "application/json",
  };
  const enrolled = await fetch(apiOrigin + "/v1/guest/browser-session/enroll", {
    method: "POST", headers: mutation, body: "{}", signal: AbortSignal.timeout(10_000),
  });
  expect(enrolled.status).toBe(204);
  expectNoStore(enrolled.headers);
  const browser = cookieFrom(enrolled, GUEST_BROWSER_COOKIE);
  const enrollment = cookieFrom(enrolled, GUEST_ENROLLMENT_COOKIE);
  expect(browser).toMatch(/^__Host-vaylet_guest_browser=vgb1\.[A-Za-z0-9_-]{43}$/);
  expect(enrollment).toMatch(/^__Host-vaylet_guest_enrollment=vge1\.[A-Za-z0-9_-]{43}$/);
  const exchanged = await fetch(apiOrigin + "/v1/guest/browser-session/exchange", {
    method: "POST",
    headers: { ...mutation, authorization: "Bearer " + token,
      cookie: browser + "; " + enrollment },
    body: "{}",
    signal: AbortSignal.timeout(10_000),
  });
  expect(exchanged.status).toBe(204);
  expectNoStore(exchanged.headers);
  return browser;
}

async function ratingCounts(target: Target, organizationId: string) {
  const result = await target.client.query<{ ratings: number; comments: number }>(
    `SELECT
       (SELECT count(*)::int FROM public.guest_ratings WHERE organization_id=$1) AS ratings,
       (SELECT count(*)::int FROM public.guest_rating_comments WHERE organization_id=$1) AS comments`,
    [organizationId],
  );
  return result.rows;
}

/** Actual AppModule, actual credentials and persisted state; no ratings are submitted. */
export async function verifyIssue463MountedTransportBoundaries(
  target: Target,
  apiOrigin: string,
): Promise<void> {
  const fixture = await seedIssue463Browser(target);
  const bearerVisit = await fixture.completedVisit();
  const browserVisit = await fixture.completedVisit();
  const allowedOrigin = process.env.GUEST_AUTH_ALLOWED_ORIGINS;
  if (!allowedOrigin || !/^http:\/\/127\.0\.0\.1:\d+$/.test(allowedOrigin)) {
    throw new Error("Issue463 P7 real browser origin was not explicitly configured.");
  }
  const scoped = { rating: 4, expectedValetSessionId: bearerVisit.id, comment: sentinel };
  const bearer = ["Content-Type", "application/json", "Authorization", "Bearer " + bearerVisit.token];
  const browser = await browserCookie(apiOrigin, browserVisit.token, allowedOrigin);
  const browserRead = await fetch(apiOrigin + "/v1/guest/session", {
    headers: { cookie: browser },
    signal: AbortSignal.timeout(10_000),
  });
  expect(browserRead.status).toBe(200);
  expectNoStore(browserRead.headers);
  expect(await browserRead.json()).toMatchObject({ valetSessionId: browserVisit.id });
  const browserHeaders = ["Content-Type", "application/json", "Cookie", browser];
  const before = await ratingCounts(target, fixture.organizationId);
  expect(before).toEqual([{ ratings: 0, comments: 0 }]);

  // Raw malformed JSON and decoded UTF-8 failures must not echo the private body.
  const malformedJson = Buffer.from(JSON.stringify(scoped).slice(0, -1) + ",", "utf8");
  expectSafe(await rawRating(apiOrigin, malformedJson, bearer), "REQUEST_INVALID", 400);
  const prefix = Buffer.from(JSON.stringify({ ...scoped, comment: "" }).slice(0, -2) + sentinel);
  const malformedUtf8 = Buffer.concat([prefix, Buffer.from("c328", "hex"), Buffer.from('"}')]);
  expectSafe(await rawRating(apiOrigin, malformedUtf8, bearer), "REQUEST_INVALID", 400);
  expectSafe(await rawRating(apiOrigin, encode(scoped), [
    "Content-Type", "text/plain", "Authorization", "Bearer " + bearerVisit.token,
  ]), "REQUEST_INVALID", 400);

  // Nest/Express default 100 KiB parser fails before the route runner. Its
  // non-SyntaxError rejection currently maps to INTERNAL_ERROR in our global
  // exception filter; assert that exact behavior until an approved API change.
  const oversized = encode({ ...scoped, comment: sentinel + "a".repeat(105_000) });
  expect(oversized.length).toBeGreaterThan(102_400);
  const oversizeResponse = await rawRating(apiOrigin, oversized, bearer);
  expectSafe(oversizeResponse, "INTERNAL_ERROR", 500);

  // Explicit Host makes these real duplicate wire headers; proxy would normalize them.
  expectSafe(await rawRating(apiOrigin, encode(scoped), [
    ...bearer, "Authorization", "Bearer " + bearerVisit.token,
  ]), "GUEST_ACCESS_INVALID", 401);
  expectSafe(await rawRating(apiOrigin, encode(scoped), [
    ...bearer, "Cookie", browser,
  ]), "GUEST_ACCESS_INVALID", 401);
  expectSafe(await rawRating(apiOrigin, encode(scoped), [
    ...browserHeaders, "Cookie", browser,
    "Origin", allowedOrigin, GUEST_BROWSER_CSRF_HEADER, GUEST_BROWSER_CSRF_VALUE,
  ]), "GUEST_ACCESS_INVALID", 401);

  for (const headers of [
    browserHeaders,
    [...browserHeaders, "Origin", "https://invalid.example", GUEST_BROWSER_CSRF_HEADER, GUEST_BROWSER_CSRF_VALUE],
    [...browserHeaders, "Origin", allowedOrigin],
    [...browserHeaders, "Origin", allowedOrigin, GUEST_BROWSER_CSRF_HEADER, "wrong"],
    [...browserHeaders, "Origin", allowedOrigin, "Origin", allowedOrigin,
      GUEST_BROWSER_CSRF_HEADER, GUEST_BROWSER_CSRF_VALUE],
  ]) {
    expectSafe(await rawRating(apiOrigin, encode(scoped), headers), "REQUEST_INVALID", 400);
  }

  // Valid browser session + Origin + CSRF reaches the real visit-binding denial.
  const validBrowserTransport = await rawRating(apiOrigin, encode(scoped), [
    ...browserHeaders, "Origin", allowedOrigin,
    GUEST_BROWSER_CSRF_HEADER, GUEST_BROWSER_CSRF_VALUE,
  ]);
  expectSafe(validBrowserTransport, "GUEST_ACCESS_INVALID", 401);
  expect(await ratingCounts(target, fixture.organizationId)).toEqual(before);
}
