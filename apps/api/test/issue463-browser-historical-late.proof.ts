// Delayed post-expiry recovery on one attested P7-owned ephemeral PG17.
// No runtime grant, no new approval, no SQL migration, no production provider.
import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { URL } from "node:url";
import { Client } from "pg";
import { expect, test } from "vitest";
import { fixture } from "./rating-disposition-ledger-fixture.mjs";
import { acquireIssue463BrowserTarget, assertContainer } from "./issue463-browser-target";
import { seedIssue463Browser } from "./issue463-browser-seed";
import { snapshotQuarantinedIssue463Restore } from "./issue463-browser-restore-pg";
import {
  appendDispositionIntent, appendDispositionReceipt,
} from "../src/modules/guest-access/rating-disposition-ledger-protocol";
import { prepareQuarantinedRestore, replayInQuarantine } from
  "../src/modules/guest-access/rating-disposition-ledger-restore";
import { createDispositionSqlAdapter } from
  "../src/modules/guest-access/rating-disposition-sql-adapter";
import { createIsolatedHistoricalErasureReplay } from
  "./issue463-browser-historical-replay";
import { interceptHistoricalPg, type HistoricalPgFault } from
  "./issue463-browser-historical-fault-pg";

type Receipt = {
  approval_id:string; organization_id:string; location_id:string; visit_id:string;
  case_id:string; action:string; approved_by:string;approved_at:Date;valid_until:Date;
  completed_at:Date|null; executed_by:string|null;outcome:string|null;
};
test("signed ORIGINAL committed erasure restores after expiry; new E action still denied",async()=>{
  const target=await acquireIssue463BrowserTarget();
  const clients:Client[]=[];
  let restored:Awaited<ReturnType<typeof snapshotQuarantinedIssue463Restore>>|undefined;
  const open=async(url:string)=>{
    const c=new Client({connectionString:url,connectionTimeoutMillis:5000});
    await c.connect();clients.push(c);return c;
  };
  try {
    const fixtureData=await seedIssue463Browser(target);
    const visit=await fixtureData.completedVisit();
    const originalRuntime=await open(process.env.DATABASE_URL!);
    const secret="Synthetic original historical erasure sentinel";
    const submitted=await originalRuntime.query<{result_code:string}>(
      "SELECT result_code FROM public.guest_rating_submit($1::text,5,$2::text,$3::uuid)",
      [visit.token,secret,visit.id]);
    expect(submitted.rows[0]?.result_code).toBe("OK");
    const approvalId=randomUUID(),caseId=randomUUID(),commandId=randomUUID();
    const a=await open(target.approverUrl);
    const e=await open(target.executorUrl);
    const approved=await a.query<{outcome:string}>(`SELECT
      public.approve_guest_rating_comment_disposition(
        $1::uuid,$2::uuid,$3::uuid,$4::uuid,'ERASE',$5::uuid,
        date_trunc('milliseconds',clock_timestamp()+interval '25 seconds')) AS outcome`,
      [approvalId,fixtureData.organizationId,fixtureData.locationId,visit.id,caseId]);
    expect(approved.rows[0]?.outcome).toBe("APPROVED");
    const scope={organizationId:fixtureData.organizationId,
      locationId:fixtureData.locationId,visitId:visit.id,
      approvalId,caseId,commandId,action:"ERASE" as const};
    const inspect=async()=>{
      const result=await target.client.query<Receipt>(`SELECT approval_id,
        organization_id,location_id,visit_id,case_id,action,approved_by,
        approved_at,valid_until,completed_at,executed_by,outcome
        FROM public.guest_rating_comment_privacy_commands
        WHERE approval_id=$1 AND organization_id=$2 AND location_id=$3
          AND visit_id=$4 AND case_id=$5`,
        [approvalId,scope.organizationId,scope.locationId,scope.visitId,caseId]);
      expect(result.rows.length).toBe(1);
      return result.rows[0]!;
    };
    const pending=await inspect();
    const {store,crypt,anchor}=await fixture();
    const dbNow=async()=>{
      const row=await target.client.query<{now:Date}>(
        "SELECT date_trunc('milliseconds',clock_timestamp()) AS now");
      return row.rows[0]!.now.toISOString();
    };
    const input={...scope,eventId:randomUUID(),
      approvedBy:pending.approved_by,approvedAt:pending.approved_at.toISOString(),
      validUntil:pending.valid_until.toISOString(),recordedAt:await dbNow()};
    await appendDispositionIntent(store,crypt,anchor,input);
    restored=await snapshotQuarantinedIssue463Restore(target,scope,secret);
    expect((await restored.state()).state).toBe("PRESENT");
    const executed=await e.query<{outcome:string}>(
      "SELECT public.apply_guest_rating_comment_disposition($1::uuid) AS outcome",
      [approvalId]);
    expect(executed.rows[0]?.outcome).toBe("ERASED");
    const committed=await inspect();
    expect(committed.completed_at).not.toBeNull();
    expect(committed.outcome).toBe("ERASED");
    const adapter=createDispositionSqlAdapter({
      async executeCommitted(){throw Error("Historical test cannot execute twice");},
    },{
      async readExactApproval(id:string){
        if(id!==approvalId) return null;
        const row=await inspect();
        return {approvalId:row.approval_id,organizationId:row.organization_id,
          locationId:row.location_id,visitId:row.visit_id,caseId:row.case_id,
          action:"ERASE",approvedBy:row.approved_by,
          approvedAt:row.approved_at.toISOString(),
          validUntil:row.valid_until.toISOString(),
          completedAt:row.completed_at?.toISOString()??null,
          executedBy:row.executed_by,outcome:row.outcome==="ERASED"?"ERASED":null};
      },
    });
    await appendDispositionReceipt(store,crypt,anchor,{
      ...scope,eventId:randomUUID(),intentEventId:input.eventId,
      executorId:committed.executed_by!,executedAt:committed.completed_at!.toISOString(),
      outcome:"ERASED",recordedAt:await dbNow(),
    },adapter);
    const plan=await prepareQuarantinedRestore(store,crypt,anchor);
    expect(plan.historicalErases).toHaveLength(1);
    expect(plan.historicalErases[0]?.validUntil).toBe(input.validUntil);
    // The original SQL COMMIT happened before TTL. Wait only for real PG
    // clock expiry, never alter the signed approval's timestamp.
    for(let i=0;i<150;i++) {
      const row=await target.client.query<{expired:boolean}>(
        "SELECT clock_timestamp()>$1::timestamptz AS expired",[input.validUntil]);
      if(row.rows[0]?.expired) break;
      await delay(200);
    }
    const deadline=await target.client.query<{expired:boolean}>(
      "SELECT clock_timestamp()>$1::timestamptz AS expired",[input.validUntil]);
    expect(deadline.rows[0]?.expired).toBe(true);
    const restoredDb="issue463_restore_"+target.owner.slice(0,12);
    const mUrl=new URL(process.env.MIGRATION_DATABASE_URL!);
    const eUrl=new URL(target.executorUrl);
    mUrl.pathname="/"+restoredDb;
    eUrl.pathname="/"+restoredDb;
    const mRestored=await open(mUrl.toString());
    const eRestored=await open(eUrl.toString());
    let restoreMigrationClient=mRestored;
    const expired=await eRestored.query<{outcome:string}>(
      "SELECT public.apply_guest_rating_comment_disposition($1::uuid) AS outcome",
      [approvalId]);
    expect(expired.rows[0]?.outcome).toBe("EXPIRED");
    expect(await restored.state()).toMatchObject({state:"PRESENT",comment_text:secret,
      outcome:null,rating:5});
    async function assertQuarantine() {
      expect(assertContainer(target.id,target.owner)).toBe(target.port);
      const row=await restoreMigrationClient.query<{db:string;role:string;login:string;
        owner:string;sid:string;runtime:boolean;active:number}>(
        `SELECT current_database() AS db,current_user AS role,session_user AS login,
          pg_get_userbyid(datdba) AS owner,
          (SELECT system_identifier::text FROM pg_control_system()) AS sid,
          has_database_privilege('issue463_p7_runtime',current_database(),'CONNECT') AS runtime,
          (SELECT count(*)::int FROM pg_stat_activity WHERE datname=current_database()
            AND usename='issue463_p7_runtime') AS active
          FROM pg_database WHERE datname=current_database()`);
      expect(row.rows).toEqual([{db:restoredDb,
        role:"issue463_p7_migrator",login:"issue463_p7_migrator",
        owner:"issue463_p7_migrator",sid:target.system,runtime:false,active:0}]);
    }
    const applyHistorical=createIsolatedHistoricalErasureReplay({
      assertQuarantined:assertQuarantine,migration:mRestored,store,verifier:crypt,anchor,
    });
    expect(await applyHistorical(null)).toBe("UNKNOWN");
    expect(await applyHistorical({...plan.historicalErases[0]!,
      visitId:randomUUID()})).toBe("UNKNOWN");
    expect(await restored.state()).toMatchObject({state:"PRESENT",
      comment_text:secret,outcome:null});
    const historical=plan.historicalErases[0]!;
    const replayOn=(migration:Client)=>createIsolatedHistoricalErasureReplay({
      assertQuarantined:assertQuarantine,migration,store,verifier:crypt,anchor,
    });
    // Real PostgreSQL executes each UPDATE before the test drops its response.
    // The same backend must roll back both child and command in the same XID.
    for(const fault of ["AFTER_CHILD","AFTER_RECEIPT"] as HistoricalPgFault[]) {
      const trapped=interceptHistoricalPg(mRestored,fault);
      expect(await replayOn(trapped.connection)(historical)).toBe("UNKNOWN");
      expect(trapped.wasInjected()).toBe(true);
      expect(await restored.state()).toMatchObject({rating:5,state:"PRESENT",
        comment_text:secret,outcome:null});
      const rolledBack=await mRestored.query<{erased_at:Date|null;
        completed_at:Date|null;executed_by:string|null}>(`
        SELECT c.erased_at,p.completed_at,p.executed_by
        FROM public.guest_rating_comments c
        JOIN public.guest_rating_comment_privacy_commands p
          ON p.visit_id=c.valet_session_id
        WHERE c.valet_session_id=$1 AND p.approval_id=$2`,
      [visit.id,approvalId]);
      expect(rolledBack.rows).toEqual([{
        erased_at:null,completed_at:null,executed_by:null,
      }]);
    }
    // Neither missing nor altered signed completion may reach even a SELECT.
    const originalReceipt=store.events[1]!;
    const originalHead=store.head;
    const watched=interceptHistoricalPg(mRestored);
    const denyOnUntrusted=replayOn(watched.connection);
    try {
      store.events.pop();
      expect(await denyOnUntrusted(historical)).toBe("UNKNOWN");
      store.events.push(originalReceipt);
      store.events[1]={...originalReceipt,caseId:randomUUID()};
      expect(await denyOnUntrusted(historical)).toBe("UNKNOWN");
      store.events[1]=originalReceipt;
      store.head={...originalHead,signature:"tampered"};
      expect(await denyOnUntrusted(historical)).toBe("UNKNOWN");
    } finally {
      store.events[1]=originalReceipt;
      store.head=originalHead;
    }
    expect(watched.queryCount()).toBe(0);
    expect(await restored.state()).toMatchObject({state:"PRESENT",
      comment_text:secret,outcome:null});
    // COMMIT succeeds on PG17, only its ACK is lost. Reconciliation must
    // return ALREADY on the exact signed retry, without a second mutation.
    const ambiguous=interceptHistoricalPg(mRestored,"COMMIT_ACK_LOST");
    expect(await replayOn(ambiguous.connection)(historical)).toBe("UNKNOWN");
    expect(ambiguous.wasInjected()).toBe(true);
    expect(await restored.state()).toMatchObject({rating:5,state:"ERASED",
      comment_text:null,outcome:"ERASED",case_id:caseId});
    expect(await replayOn(mRestored)(historical)).toBe("ALREADY");
    const historyTarget={
      ...restored.replayTarget,
      async eraseTextAndKeepTombstone(visit:typeof scope, proof:typeof plan.historicalErases[number]){
        if(visit.approvalId!==scope.approvalId ||visit.visitId!==scope.visitId ||
            visit.organizationId!==scope.organizationId ||
            visit.locationId!==scope.locationId ||visit.caseId!==scope.caseId)
          return "UNKNOWN" as const;
        return applyHistorical(proof);
      },
    };
    for(let i=0;i<2;i++) {
      expect(await replayInQuarantine(store,crypt,anchor,historyTarget))
        .toEqual({replayVerified:true,admission:"DENY"});
      expect(await restored.state()).toMatchObject({rating:5,state:"ERASED",
        comment_text:null,outcome:"ERASED",case_id:caseId});
    }
    const actual=await mRestored.query<{erased_at:Date;completed_at:Date;
      executed_by:string;rating:number}>(`SELECT c.erased_at,
      p.completed_at,p.executed_by,r.rating
      FROM public.guest_rating_comments c
      JOIN public.guest_ratings r ON r.valet_session_id=c.valet_session_id
      JOIN public.guest_rating_comment_privacy_commands p
        ON p.visit_id=c.valet_session_id
      WHERE c.valet_session_id=$1 AND p.approval_id=$2`,[visit.id,approvalId]);
    expect(actual.rows[0]?.erased_at.toISOString())
      .toBe(committed.completed_at!.toISOString());
    expect(actual.rows[0]?.completed_at.toISOString())
      .toBe(committed.completed_at!.toISOString());
    expect(actual.rows[0]?.executed_by).toBe(committed.executed_by);
    expect(actual.rows[0]?.rating).toBe(5);
    // A second genuine snapshot is taken AFTER the original E COMMIT and
    // beyond approval TTL. This case must be ALREADY, not require c.erased_at
    // to equal command.completed_at (separate W2 server clock reads).
    const originalChild=await target.client.query<{erased_at:Date}>(`
      SELECT erased_at FROM public.guest_rating_comments
      WHERE organization_id=$1 AND location_id=$2 AND valet_session_id=$3`,
      [scope.organizationId,scope.locationId,scope.visitId]);
    const originalT=originalChild.rows[0]?.erased_at.toISOString();
    expect(originalT).toBeDefined();
    expect(originalT! >= pending.approved_at.toISOString()).toBe(true);
    expect(originalT! <= committed.completed_at!.toISOString()).toBe(true);
    await mRestored.end();
    await eRestored.end();
    await restored.close();
    restored=await snapshotQuarantinedIssue463Restore(
      target,scope,secret,"ERASED");
    restoreMigrationClient=await open(mUrl.toString());
    const replayAfterE=createIsolatedHistoricalErasureReplay({
      assertQuarantined:assertQuarantine,migration:restoreMigrationClient,
      store,verifier:crypt,anchor,
    });
    expect(await replayAfterE(plan.historicalErases[0]!)).toBe("ALREADY");
    expect(await replayAfterE(plan.historicalErases[0]!)).toBe("ALREADY");
    expect(await restored.state()).toMatchObject({
      rating:5,state:"ERASED",comment_text:null,outcome:"ERASED",case_id:caseId,
    });
    const intact=await restoreMigrationClient.query<{erased_at:Date;
      completed_at:Date}>(`SELECT c.erased_at,p.completed_at
      FROM public.guest_rating_comments c
      JOIN public.guest_rating_comment_privacy_commands p
        ON p.visit_id=c.valet_session_id
      WHERE c.valet_session_id=$1 AND p.approval_id=$2`,
      [visit.id,approvalId]);
    expect(intact.rows[0]?.erased_at.toISOString()).toBe(originalT);
    expect(intact.rows[0]?.completed_at.toISOString())
      .toBe(committed.completed_at!.toISOString());
  } finally {
    try { await Promise.allSettled(clients.map(client=>client.end())); }
    finally {
      try { await restored?.close(); }
      finally { await target.close(); }
    }
  }
},180_000);
