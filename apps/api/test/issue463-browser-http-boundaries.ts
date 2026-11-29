import { Client } from "pg";
import { expect } from "vitest";
import { guestRatingSubmissionResponseSchema } from "@valet/contracts";
import type { acquireIssue463BrowserTarget } from "./issue463-browser-target";
import { seedIssue463Browser } from "./issue463-browser-seed";

type Target = Awaited<ReturnType<typeof acquireIssue463BrowserTarget>>;

export async function issue463SourceFailures(target: Target): Promise<number> {
  const result = await target.client.query<{ n: number }>(
    "SELECT count(*)::int n FROM public.anti_abuse_events WHERE scope='v1:guest-client-address' AND state='COUNTED'");
  if (result.rows.length !== 1) throw Error("Issue463 anti-abuse count absent.");
  return result.rows[0]!.n;
}

/** Real mounted strict HTTP, no API mocking. Separate owned synthetic scopes. */
export async function verifyIssue463HttpBoundaries(target: Target, apiOrigin: string) {
  const fixture = await seedIssue463Browser(target);
  const first = await fixture.completedVisit();
  const other = await fixture.completedVisit();
  const post = (visit: typeof first, body: unknown) => fetch(apiOrigin + "/v1/guest/session/rating", {
    method: "POST",
    headers: { authorization: "Bearer " + visit.token, "content-type": "application/json" },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(10_000),
  });
  const request = { rating: 5, expectedValetSessionId: first.id, comment: "synthetic-boundary" };
  const sourceBefore = await issue463SourceFailures(target);
  for (const invalid of [
    { ...request, comment: 42 }, { ...request, admin: true },
    { ...request, comment: "a".repeat(1001) },
    { ...request, comment: "\u{1F600}".repeat(1000) + "a" },
    { ...request, comment: "a\u0000b" },
    { ...request, comment: "a\u202Eb" },
    { ...request, comment: "\uD800" },
  ]) {
    const response = await post(first, invalid);
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({code:"REQUEST_INVALID"});
  }
  expect(await issue463SourceFailures(target)).toBe(sourceBefore);
  expect((await post(first,{...request,expectedValetSessionId:other.id})).status).toBe(401);
  expect(await issue463SourceFailures(target)).toBe(sourceBefore+1);
  const zero = await target.client.query<{n:number}>(
    "SELECT count(*)::int n FROM public.guest_ratings WHERE organization_id=$1",[fixture.organizationId]);
  expect(zero.rows).toEqual([{n:0}]);

  // Exactly 1,000 scalars / 4,000 UTF-8 bytes is valid.
  const maximum = "\u{1F600}".repeat(1000);
  const accepted = await post(first,{...request,comment:maximum});
  expect(accepted.status).toBe(200);
  const body = guestRatingSubmissionResponseSchema.parse(await accepted.json());
  expect(Object.keys(body).sort()).toEqual(["ratedAt","rating","valetSessionId"]);
  expect(body.valetSessionId).toBe(first.id);
  const row = await target.client.query(
    "SELECT char_length(comment_text)::int chars,octet_length(comment_text)::int bytes,comment_text=$1 exact FROM public.guest_rating_comments WHERE organization_id=$2 AND valet_session_id=$3",
    [maximum,fixture.organizationId,first.id]);
  expect(row.rows).toEqual([{chars:1000,bytes:4000,exact:true}]);
  expect((await post(first,{...request,comment:"different"})).status).toBe(409);
  expect(await issue463SourceFailures(target)).toBe(sourceBefore+1);
  const unicode = " \uFFFD\r\nSynthetic\rLine\u00a0 ";
  const acceptedOther=await post(other,{rating:3,expectedValetSessionId:other.id,comment:unicode});
  expect(acceptedOther.status).toBe(200);
  const canonical=await target.client.query(
    "SELECT comment_text=$1 exact FROM public.guest_rating_comments WHERE organization_id=$2 AND valet_session_id=$3",
    ["\uFFFD\nSynthetic\nLine",fixture.organizationId,other.id]);
  expect(canonical.rows).toEqual([{exact:true}]);

  const revoked = await seedIssue463Browser(target);
  const denied = await revoked.completedVisit();
  const a = new Client({connectionString:target.approverUrl,connectionTimeoutMillis:5000});
  try {
    await a.connect();
    const result = await a.query(
      "SELECT public.revoke_guest_rating_comment_notice($1::uuid,$2::uuid,1,gen_random_uuid()) outcome",
      [revoked.organizationId,revoked.locationId]);
    expect(result.rows).toEqual([{outcome:"REVOKED"}]);
  } finally { await a.end(); }
  const failures = await issue463SourceFailures(target);
  const rejection = await post(denied,{rating:5,expectedValetSessionId:denied.id,comment:"Synthetic revoked notice."});
  expect(rejection.status).toBe(400);
  expect(await rejection.json()).toMatchObject({code:"REQUEST_INVALID"});
  expect(await issue463SourceFailures(target)).toBe(failures);
  const absent = await target.client.query(
    "SELECT (SELECT count(*)::int FROM public.guest_ratings WHERE valet_session_id=$1) ratings,(SELECT count(*)::int FROM public.guest_rating_comments WHERE valet_session_id=$1) comments",
    [denied.id]);
  expect(absent.rows).toEqual([{ratings:0,comments:0}]);
  // Explicit legacy stars-only remains valid after revoked notice.
  expect((await post(denied,{rating:4})).status).toBe(200);
  const legacy = await target.client.query(
    "SELECT r.rating,c.state FROM public.guest_ratings r LEFT JOIN public.guest_rating_comments c USING(organization_id,location_id,valet_session_id) WHERE r.valet_session_id=$1",
    [denied.id]);
  expect(legacy.rows).toEqual([{rating:4,state:null}]);
  expect(await issue463SourceFailures(target)).toBe(failures);
}
