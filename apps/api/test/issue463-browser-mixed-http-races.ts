// GA07 focused companion for Prime's already-mounted real P7 HTTP application.
// Requires an attested target + the exact allowed Customer origin from P7.
import { randomBytes } from "node:crypto";
import { expect } from "vitest";
import {
  GUEST_BROWSER_CSRF_HEADER, GUEST_BROWSER_CSRF_VALUE,
  guestRatingSubmissionResponseSchema,
} from "@valet/contracts";
import { AntiAbuseKeyDeriver } from "../src/modules/anti-abuse/anti-abuse-key";
import type { acquireIssue463BrowserTarget } from "./issue463-browser-target";
import { seedIssue463Browser } from "./issue463-browser-seed";

type Target = Awaited<ReturnType<typeof acquireIssue463BrowserTarget>>;
const fresh = (prefix: string) => prefix + randomBytes(32).toString("base64url");

/** Test-only overlap: real browser and legacy SQL verifiers remain unconsumed. */
async function attachBrowser(target: Target, visitId: string) {
  const browser=fresh("vgb1."),enrollment=fresh("vge1.");
  await target.client.query("BEGIN");
  try {
    const inserted=await target.client.query<{id:string}>(`INSERT INTO
      public.guest_browser_enrollments
      (enrollment_token_hash,browser_session_token_hash,expires_at,
       valet_session_id,credential_generation,exchanged_at)
      VALUES(public.guest_browser_hash_secret($1),
        public.guest_browser_hash_secret($2),clock_timestamp()+interval '30 minutes',
        $3,1,clock_timestamp()) RETURNING id`,
    [enrollment,browser,visitId]);
    await target.client.query(`INSERT INTO public.guest_browser_sessions
      (valet_session_id,credential_generation,enrollment_id,token_hash)
      VALUES($1,1,$2,public.guest_browser_hash_secret($3))`,
    [visitId,inserted.rows[0]!.id,browser]);
    await target.client.query("COMMIT");
  } catch(error) {
    await target.client.query("ROLLBACK");
    throw error;
  }
  return browser;
}

export async function verifyIssue463HttpMixedCredentialRaces(
  target: Target,apiOrigin: string,guestOrigin: string,
) {
  const fixture=await seedIssue463Browser(target);
  const receipt: {scenario:string;statuses:number[];parents:number;
    children:number}[]=[];
  async function run(
    scenario: string,first: "browser"|"bearer",second: "browser"|"bearer",
    firstRating: number,secondRating: number,
    firstComment: string|null,secondComment: string|null,
    legacyFirst=false,
  ) {
    const visit=await fixture.completedVisit();
    const browser=await attachBrowser(target,visit.id);
    const send=(mode:"browser"|"bearer",rating:number,
      comment:string|null,legacy:boolean)=>fetch(
      apiOrigin+"/v1/guest/session/rating",{
        method:"POST",
        headers: mode==="bearer"
          ? {authorization:"Bearer "+visit.token,"content-type":"application/json"}
          : {cookie:"__Host-vaylet_guest_browser="+browser,
              origin:guestOrigin,"content-type":"application/json",
              [GUEST_BROWSER_CSRF_HEADER]:GUEST_BROWSER_CSRF_VALUE},
        body: JSON.stringify(legacy?{rating}:{
          rating,expectedValetSessionId:visit.id,comment,
        }),
        signal:AbortSignal.timeout(12_000),
      });
    const [a,b]=await Promise.all([
      send(first,firstRating,firstComment,legacyFirst),
      send(second,secondRating,secondComment,false),
    ]);
    const statuses=[a.status,b.status].sort((x,y)=>x-y);
    expect(statuses).toEqual(firstRating===secondRating &&
      firstComment===secondComment?[200,200]:[200,409]);
    const success=a.status===200?a:b;
    const body=guestRatingSubmissionResponseSchema.parse(await success.json());
    expect(body.valetSessionId).toBe(visit.id);
    if(statuses[1]===200) {
      const other=guestRatingSubmissionResponseSchema.parse(
        await (success===a?b:a).json());
      expect(other).toEqual(body);
    }
    const persisted=await target.client.query<{
      parents:number;children:number;rating:number;
      comment:string|null;rated_at:Date;
    }>(`SELECT
      (SELECT count(*)::int FROM public.guest_ratings
       WHERE valet_session_id=$1) parents,
      (SELECT count(*)::int FROM public.guest_rating_comments
       WHERE valet_session_id=$1) children,
      (SELECT rating FROM public.guest_ratings WHERE valet_session_id=$1) rating,
      (SELECT comment_text FROM public.guest_rating_comments
       WHERE valet_session_id=$1) comment,
      (SELECT rated_at FROM public.guest_ratings WHERE valet_session_id=$1) rated_at`,
    [visit.id]);
    const row=persisted.rows[0]!;
    expect(row.parents).toBe(1);
    expect(row.children).toBe(firstComment===null?0:1);
    expect(row.rated_at.toISOString()).toBe(body.ratedAt);
    expect(row.rating).toBe(body.rating);
    expect(row.comment).toBe(firstComment===null?null:
      (a.status===200?firstComment:secondComment));
    // Both credentials must consume Class-C events under the same visit group.
    // A business conflict must not leave orphan PENDING or ungrouped events.
    const deriver = new AntiAbuseKeyDeriver();
    const group = deriver.derive("v1:guest-token", "visit:"+visit.id).keyHash;
    const credentialKeys = [
      deriver.derive("v1:guest-token",visit.token).keyHash,
      deriver.derive("v1:guest-token",browser).keyHash,
    ].sort();
    const accounting = await target.client.query<{
      key_hash:string;group_key_hash:string|null;state:string;
      request_class:string|null;
    }>(`SELECT key_hash,group_key_hash,state,request_class
      FROM public.anti_abuse_events
      WHERE scope='v1:guest-token'
        AND (group_key_hash=$1 OR key_hash=ANY($2::text[]))
      ORDER BY key_hash`,[group,credentialKeys]);
    expect(accounting.rows).toEqual(credentialKeys.map(key_hash=>({
      key_hash,group_key_hash:group,state:"COUNTED",request_class:"C",
    })));
    receipt.push({scenario,statuses,parents:row.parents,children:row.children});
  }
  await run("GA07_LEGACY2_BROWSER4_NULL","bearer","browser",4,4,null,null,true);
  await run("GA07_BEARER4_BROWSER4_IDENTICAL","bearer","browser",5,5,
    "HTTP mixed text","HTTP mixed text");
  await run("GA07_BROWSER4_BEARER4_CONFLICT","browser","bearer",5,5,
    "HTTP first text","HTTP conflicting text");
  return {result:"PASS" as const,scope:"GA07_HTTP_CONCURRENT_WRITERS",
    scenarios:receipt.length,receipt};
}
