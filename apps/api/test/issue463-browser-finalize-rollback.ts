// GA07: test-only failure after *real* finalize, before the Guest rating XID
// commits. The genuine AppModule/SQL/provisioned runtime remain unchanged.
import type { INestApplication } from "@nestjs/common";
import { expect } from "vitest";
import {
  GUEST_BROWSER_CSRF_HEADER, GUEST_BROWSER_CSRF_VALUE,
  guestRatingSubmissionResponseSchema,
} from "@valet/contracts";
import { AntiAbuseService } from "../src/modules/anti-abuse/anti-abuse.service";
import type { acquireIssue463BrowserTarget } from "./issue463-browser-target";
import { browserCookie } from "./issue463-browser-mounted-transport";
import { seedIssue463Browser } from "./issue463-browser-seed";

type Target = Awaited<ReturnType<typeof acquireIssue463BrowserTarget>>;

/** Never read comment text through runtime: inspect with attested migrator. */
async function persisted(target: Target, visitId: string) {
  const rows=await target.client.query<{
    parents:number;children:number;rating:number|null;comment:string|null;
    rated_at:Date|null;
  }>(`SELECT
    (SELECT count(*)::int FROM public.guest_ratings WHERE valet_session_id=$1) parents,
    (SELECT count(*)::int FROM public.guest_rating_comments WHERE valet_session_id=$1) children,
    (SELECT rating FROM public.guest_ratings WHERE valet_session_id=$1) rating,
    (SELECT comment_text FROM public.guest_rating_comments WHERE valet_session_id=$1) comment,
    (SELECT rated_at FROM public.guest_ratings WHERE valet_session_id=$1) rated_at`,
  [visitId]);
  return rows.rows[0]!;
}

/** Must run serially on Prime's attested mounted P7 AppModule, not production. */
export async function verifyIssue463FinalizeRollback(
  app: INestApplication,target: Target,apiOrigin: string,guestOrigin: string,
) {
  if (process.env.ISSUE463_BROWSER_QA!=="I_OWN_DISPOSABLE_463" ||
      process.env.RATING_FEEDBACK_STAGE!=="P5_TEST" ||
      process.env.GUEST_AUTH_ALLOWED_ORIGINS!==guestOrigin) {
    throw new Error("Issue463 GA07 fault test requires owned mounted P7.");
  }
  const antiAbuse=app.get(AntiAbuseService,{strict:false});
  const receipt: {mode:string;failedStatus:number;retryStatus:number;
    injected:number;parents:number;children:number}[]=[];
  for(const mode of ["bearer","browser"] as const) {
    const fixture=await seedIssue463Browser(target);
    const visit=await fixture.completedVisit();
    const other=await fixture.completedVisit();
    const cookie=mode==="browser"
      ?await browserCookie(apiOrigin,visit.token,guestOrigin):undefined;
    const secret=mode==="browser"?cookie!.slice(cookie!.indexOf("=")+1):visit.token;
    const key=antiAbuse.key("v1:guest-token",secret).keyHash;
    const comment="ISSUE463_GA07_SYNTHETIC_FINALIZE_ROLLBACK_"+mode;
    const body={rating:5,expectedValetSessionId:visit.id,comment};
    const post=(payload:typeof body=body)=>fetch(apiOrigin+"/v1/guest/session/rating",{
      method:"POST",
      headers:mode==="bearer"
        ?{authorization:"Bearer "+visit.token,"content-type":"application/json"}
        :{cookie:cookie!,origin:guestOrigin,"content-type":"application/json",
          [GUEST_BROWSER_CSRF_HEADER]:GUEST_BROWSER_CSRF_VALUE},
      body:JSON.stringify(payload),signal:AbortSignal.timeout(10_000),
    });
    expect(await persisted(target,visit.id)).toEqual({
      parents:0,children:0,rating:null,comment:null,rated_at:null,
    });
    let injected=0;
    const original=antiAbuse.finalizeInTransaction;
    antiAbuse.finalizeInTransaction=async (transaction,reservation,state)=>{
      await original.call(antiAbuse,transaction,reservation,state);
      if(state==="IGNORED" && reservation.authenticatedAddressKey!==undefined &&
          reservation.key.keyHash===key) {
        injected++;
        // Only AFTER real rating INSERT + original finalize in the same XID.
        // GuestRatingService maps this to ANTI_ABUSE_UNAVAILABLE and rolls back.
        throw new Error("ISSUE463_TEST_ONLY_FINALIZE_ABORT");
      }
    };
    let failedStatus=0;
    try {
      const mismatched=await post({...body,expectedValetSessionId:other.id});
      expect(mismatched.status).toBe(401);
      expect(injected).toBe(0);
      expect(await persisted(target,other.id)).toMatchObject({
        parents:0,children:0,
      });
      const rejected=await post();
      failedStatus=rejected.status;
      expect(rejected.status).toBe(503);
      expect(rejected.headers.get("cache-control")).toContain("no-store");
      const publicBody=await rejected.text();
      expect(JSON.parse(publicBody)).toMatchObject({
        code:"ANTI_ABUSE_UNAVAILABLE",
      });
      expect(publicBody).not.toContain(comment);
      expect(publicBody).not.toContain(secret);
      expect(injected).toBe(1);
      // The original SQL writer did run, but the outer rating XID rolled back.
      expect(await persisted(target,visit.id)).toEqual({
        parents:0,children:0,rating:null,comment:null,rated_at:null,
      });
    } finally {
      antiAbuse.finalizeInTransaction=original;
    }
    const retry=await post();
    expect(retry.status).toBe(200);
    const accepted=guestRatingSubmissionResponseSchema.parse(await retry.json());
    expect(accepted).toMatchObject({rating:5,valetSessionId:visit.id});
    const row=await persisted(target,visit.id);
    expect(row).toEqual({parents:1,children:1,rating:5,comment,
      rated_at:new Date(accepted.ratedAt)});
    receipt.push({mode,failedStatus,retryStatus:retry.status,
      injected,parents:row.parents,children:row.children});
  }
  expect(receipt.map((entry)=>entry.mode)).toEqual(["bearer","browser"]);
  return {result:"PASS" as const,scope:"GA07_FINALIZE_ROLLBACK",
    scenarios:receipt.length,receipt};
}
