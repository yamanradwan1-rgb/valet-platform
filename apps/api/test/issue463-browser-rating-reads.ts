import { expect } from "vitest";
import { customerFeedbackAnalyticsResponseSchema, customerFeedbackAnalyticsWithCommentsResponseSchema } from "@valet/contracts";
import type { acquireIssue463BrowserTarget } from "./issue463-browser-target";
import type { seedIssue463Browser } from "./issue463-browser-seed";

type Target = Awaited<ReturnType<typeof acquireIssue463BrowserTarget>>;
type Fixture = Awaited<ReturnType<typeof seedIssue463Browser>>;

/** Real mounted HTTP, separately authenticated manager; no injected bearer. */
export async function verifyIssue463RatingReads(
  target: Target, apiOrigin: string, dashboardOrigin: string,
  fixture: Fixture, deniedFixture: Fixture, comment: string,
) {
  const login = await fetch(apiOrigin + "/v1/staff/auth/login", {
    method: "POST",
    headers: { origin: dashboardOrigin, "content-type": "application/json" },
    body: JSON.stringify({ email: fixture.email, password: fixture.password }),
    signal: AbortSignal.timeout(10_000),
  });
  expect(login.status).toBe(200);
  const body = await login.json() as { accessToken?: unknown };
  if (typeof body.accessToken !== "string" || body.accessToken.length === 0) {
    throw new Error("Issue463 actual manager login did not issue a bearer.");
  }
  const authorization = "Bearer " + body.accessToken;
  const result = await target.client.query<{ from_day: string; to_day: string }>(
    `SELECT to_char((clock_timestamp() AT TIME ZONE 'Asia/Amman')::date-1,'YYYY-MM-DD') AS from_day,
      to_char((clock_timestamp() AT TIME ZONE 'Asia/Amman')::date,'YYYY-MM-DD') AS to_day`);
  const dates = result.rows[0]!;
  const period = new URLSearchParams({ from: dates.from_day, to: dates.to_day });
  const path = (location: string) => apiOrigin +
    "/v1/staff/dashboard/locations/" + location + "/analytics/ratings?" + period.toString();
  const read = (url: string, bearer?: string) => fetch(url, {
    headers: bearer ? { authorization: bearer } : {},
    signal: AbortSignal.timeout(10_000),
  });
  const numeric = await read(path(fixture.locationId), authorization);
  expect(numeric.status).toBe(200);
  expect(numeric.headers.get("cache-control")).toContain("no-store");
  const legacy = customerFeedbackAnalyticsResponseSchema.parse(await numeric.json());
  const expanded = await read(path(fixture.locationId) + "&includeComments=true", authorization);
  expect(expanded.status).toBe(200);
  expect(expanded.headers.get("cache-control")).toContain("no-store");
  const feedback = customerFeedbackAnalyticsWithCommentsResponseSchema.parse(await expanded.json());
  expect(feedback.recentRatings).toHaveLength(4);
  expect(feedback.eligibleCompletedVisits).toBe(4);
  expect(feedback.ratedVisits).toBe(4);
  expect(feedback.recentRatings.filter(row => row.comment !== null)).toHaveLength(2);
  expect(feedback.recentRatings.some(row => row.comment === comment)).toBe(true);
  expect({ ...feedback, recentRatings: feedback.recentRatings.map(({ comment: ignored, ...row }) => {
    void ignored;
    return row;
  }) }).toEqual(legacy);
  const forbidden = await read(path(deniedFixture.locationId) + "&includeComments=true", authorization);
  expect(forbidden.status).toBe(404);
  expect(forbidden.headers.get("cache-control")).toContain("no-store");
  expect(await forbidden.json()).toMatchObject({ code: "AUTHORIZATION_DENIED" });
  const anonymous = await read(path(fixture.locationId) + "&includeComments=true");
  expect(anonymous.status).toBe(401);
  const valid31 = await read(apiOrigin +
    "/v1/staff/dashboard/locations/" + fixture.locationId +
    "/analytics/ratings?from=2026-01-01&to=2026-01-31&includeComments=true", authorization);
  expect(valid31.status).toBe(200);
  expect(valid31.headers.get("cache-control")).toContain("no-store");
  const empty = customerFeedbackAnalyticsWithCommentsResponseSchema.parse(await valid31.json());
  expect(empty).toMatchObject({eligibleCompletedVisits:0,ratedVisits:0,recentRatings:[]});
  for (const query of [
    "from=2026-01-01&to=2026-02-01&includeComments=true",
    "from=2026-02-30&to=2026-03-01&includeComments=true",
    period.toString()+"&includeComments=false",
    period.toString()+"&includeComments=TRUE",
    period.toString()+"&includeComments=true&includeComments=true",
    period.toString()+"&includeComments=true&admin=true",
  ]) {
    const bad=await read(apiOrigin+"/v1/staff/dashboard/locations/"+fixture.locationId+"/analytics/ratings?"+query,authorization);
    expect(bad.status).toBe(400);
    expect(bad.headers.get("cache-control")).toContain("no-store");
    expect(await bad.json()).toMatchObject({code:"REQUEST_INVALID"});
  }
  const unauthorizedCompany = await read(apiOrigin+
    "/v1/staff/management/organizations/"+fixture.organizationId+
    "/analytics/ratings?"+period.toString()+"&includeComments=true",authorization);
  expect(unauthorizedCompany.status).toBe(404);
  expect(unauthorizedCompany.headers.get("cache-control")).toContain("no-store");
  expect(await unauthorizedCompany.json()).toMatchObject({code:"AUTHORIZATION_DENIED"});
}
