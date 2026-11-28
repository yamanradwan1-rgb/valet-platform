// DB07/PR05: actual persisted Guest credentials and A/E disposition lock edges.
// Run only after Prime's exact P7 owned PG17 attestation and P5_TEST stage.
import assert from "node:assert/strict";
import console from "node:console";
import process from "node:process";
import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import pg from "pg";
import { assertP7SqlTarget } from "../../../apps/api/tools/issue463-browser-proof-sql-target.mjs";
import { seedMixedRaceFixture } from "./issue463-p2-mixed-race-fixture.mjs";

const target=await assertP7SqlTarget();
// Count only successful eq()/blocked() assertions; receipt guards below
// deliberately do not increment this number.
const EXPECTED_ASSERTIONS=48,EXPECTED_SCENARIOS=9;
const clients=[],receipt=[];
let assertions=0;
function eq(actual,expected,label) {
  assert.deepEqual(actual,expected,label);
  assertions++;
}
async function connect(key) {
  const client=new pg.Client({connectionString:process.env[key],
    connectionTimeoutMillis:5000});
  await client.connect();clients.push(client);
  await client.query("SET statement_timeout='8000ms'");
  return client;
}
const one=async(c,sql,args=[]) => (await c.query(sql,args)).rows[0];
const ratingSql={
  browser:"SELECT * FROM public.guest_browser_rating_submit($1::text,$2::int,$3::text,$4::uuid)",
  bearer:"SELECT * FROM public.guest_rating_submit($1::text,$2::int,$3::text,$4::uuid)",
};
function rate(client,visit,mode,comment="Privacy-race content",stars=5) {
  return one(client,ratingSql[mode],
    [visit[mode],stars,comment,visit.id]);
}
async function blocked(observer,pid,expected,label) {
  let ids=[];
  for(let n=0;n<45;n++) {
    ids=(await one(observer,"SELECT pg_blocking_pids($1) AS ids",[pid])).ids;
    if(ids.includes(expected)) break;
    await delay(50);
  }
  assert.ok(ids.includes(expected),label);
  assertions++;
}
async function persisted(m,visit) {
  return one(m,`SELECT
    (SELECT count(*)::int FROM public.guest_ratings WHERE valet_session_id=$1) AS parents,
    (SELECT count(*)::int FROM public.guest_rating_comments WHERE valet_session_id=$1) AS children,
    (SELECT rating FROM public.guest_ratings WHERE valet_session_id=$1) AS rating,
    (SELECT state FROM public.guest_rating_comments WHERE valet_session_id=$1) AS state,
    (SELECT comment_text FROM public.guest_rating_comments WHERE valet_session_id=$1) AS comment`,
  [visit.id]);
}
let m,r1,r2,observer,a,e;
try {
  m=await connect("MIGRATION_DATABASE_URL");
  r1=await connect("DATABASE_URL");
  r2=await connect("DATABASE_URL");
  observer=await connect("MIGRATION_DATABASE_URL");
  a=await connect("RATING_FEEDBACK_APPROVER_DATABASE_URL");
  e=await connect("RATING_FEEDBACK_EXECUTOR_DATABASE_URL");
  const identity=await one(m,`SELECT current_database() AS db,current_user AS role,
    system_identifier::text AS sid FROM pg_control_system()`);
  eq(identity,{db:target.database,role:"issue463_p7_migrator",sid:target.system},
    "exact attested PG17 target");
  for(const [client,principal] of [
    [r1,"issue463_p7_runtime"],[r2,"issue463_p7_runtime"],
    [a,"vaylet_rating_feedback_privacy_approver"],
    [e,"vaylet_rating_feedback_privacy_executor"],
  ]) eq((await one(client,"SELECT current_user AS role")).role,
    principal,"actual restricted SQL identity");
  eq((await one(r1,"SELECT public.rating_feedback_is_protected() ready")).ready,
    true,"P5_TEST protected phase");
  const fixture=await seedMixedRaceFixture(m,a);
  const mPid=(await one(m,"SELECT pg_backend_pid() pid")).pid;
  const writerPid=(await one(r1,"SELECT pg_backend_pid() pid")).pid;
  const ePid=(await one(e,"SELECT pg_backend_pid() pid")).pid;
  async function mutationFirst(label,mode,field) {
    const visit=await fixture.visit();
    const sql=field==="generation"
      ? `UPDATE public.valet_sessions
          SET customer_access_generation=customer_access_generation+1
          WHERE id=$1`
      : field==="expiry"
        ? `UPDATE public.valet_sessions
            SET customer_access_expires_at=clock_timestamp()-interval '1 second'
            WHERE id=$1`
        : `UPDATE public.valet_sessions
            SET customer_access_revoked_at=clock_timestamp() WHERE id=$1`;
    let pending;
    await m.query("BEGIN");
    try {
      await m.query(sql,[visit.id]);
      pending=rate(r1,visit,mode);
      void pending.catch(()=>undefined);
      await blocked(observer,writerPid,mPid,label+" waits for mutation");
      await m.query("COMMIT");
      eq((await pending).result_code,"INVALID_ACCESS",
        label+" fresh post-lock authority denies writer");
      eq(await persisted(m,visit),
        {parents:0,children:0,rating:null,state:null,comment:null},
        label+" no parent or content after invalidated credential");
      receipt.push({label,ordering:"credential-first",outcome:"INVALID_ACCESS",
        parentCount:0,childCount:0});
    } finally {
      await m.query("ROLLBACK").catch(()=>undefined);
      if(pending) await Promise.allSettled([pending]);
    }
  }
  await mutationFirst("BROWSER4_GENERATION_FIRST","browser","generation");
  await mutationFirst("BEARER4_EXPIRE_FIRST","bearer","expiry");
  await mutationFirst("BROWSER4_REVOKE_FIRST","browser","revoke");
  await mutationFirst("BEARER4_REVOKE_FIRST","bearer","revoke");
  async function writerFirst(label,mode,field) {
    const visit=await fixture.visit();
    const sql=field==="generation"
      ? "UPDATE public.valet_sessions SET customer_access_generation=customer_access_generation+1 WHERE id=$1"
      : field==="expiry"
        ? "UPDATE public.valet_sessions SET customer_access_expires_at=clock_timestamp()-interval '1 second' WHERE id=$1"
        : "UPDATE public.valet_sessions SET customer_access_revoked_at=clock_timestamp() WHERE id=$1";
    let pending;
    await r1.query("BEGIN");
    await m.query("BEGIN");
    try {
      eq((await rate(r1,visit,mode)).result_code,"OK",
        label+" first writer records rating inside real XID");
      pending=m.query(sql,[visit.id]);
      void pending.catch(()=>undefined);
      await blocked(observer,mPid,writerPid,label+" mutation waits on guest visit");
      await r1.query("COMMIT");
      eq((await pending).rowCount,1,label+" mutation resumes after guest COMMIT");
      await m.query("COMMIT");
      eq((await rate(r2,visit,mode)).result_code,"INVALID_ACCESS",
        label+" stale credential denied on retry");
      eq(await persisted(m,visit),
        {parents:1,children:1,rating:5,state:"PRESENT",
          comment:"Privacy-race content"},
        label+" committed first rating remains immutable");
      receipt.push({label,ordering:"writer-first",outcome:"OK then INVALID_ACCESS",
        parentCount:1,childCount:1});
    } finally {
      await r1.query("ROLLBACK").catch(()=>undefined);
      await m.query("ROLLBACK").catch(()=>undefined);
      if(pending) await Promise.allSettled([pending]);
    }
  }
  await writerFirst("BROWSER4_GENERATION_SECOND","browser","generation");
  await writerFirst("BEARER4_EXPIRE_SECOND","bearer","expiry");
  await writerFirst("BEARER4_REVOKE_SECOND","bearer","revoke");
  async function approveErase(visit) {
    const approval=randomUUID(),caseId=randomUUID();
    const result=await one(a,`SELECT public.approve_guest_rating_comment_disposition(
      $1::uuid,$2::uuid,$3::uuid,$4::uuid,'ERASE',$5::uuid,$6::timestamptz) outcome`,
    [approval,fixture.organizationId,fixture.locationId,visit.id,caseId,
      new Date(Date.now()+3600000)]);
    eq(result.outcome,"APPROVED","A authorizes exact visit ERASE");
    return approval;
  }
  const applySql="SELECT public.apply_guest_rating_comment_disposition($1::uuid) outcome";
  async function erasureState(visit,label) {
    eq(await persisted(m,visit),{parents:1,children:1,rating:5,
      state:"ERASED",comment:null},label+" tombstone and immutable stars");
    eq((await rate(r2,visit,"browser")).result_code,"CONFLICT",
      label+" browser retry cannot resurrect text");
    eq((await rate(r2,visit,"bearer")).result_code,"CONFLICT",
      label+" bearer retry cannot resurrect text");
  }
  {
    const visit=await fixture.visit(),approval=await approveErase(visit);
    let pending;
    await r1.query("BEGIN");
    await e.query("BEGIN");
    try {
      eq((await rate(r1,visit,"browser")).result_code,"OK",
        "PR05 writer-first creates atomic rating");
      pending=one(e,applySql,[approval]);
      void pending.catch(()=>undefined);
      await blocked(observer,ePid,writerPid,"PR05 E waits for uncommitted Guest");
      await r1.query("COMMIT");
      eq((await pending).outcome,"ERASED","PR05 E erases after writer commits");
      await e.query("COMMIT");
      await erasureState(visit,"PR05 writer-first");
      receipt.push({label:"PR05_WRITER_FIRST",ordering:"writer-first",
        outcome:"ERASED",parentCount:1,childCount:1});
    } finally {
      await r1.query("ROLLBACK").catch(()=>undefined);
      await e.query("ROLLBACK").catch(()=>undefined);
      if(pending) await Promise.allSettled([pending]);
    }
  }
  {
    const visit=await fixture.visit();
    eq((await rate(r1,visit,"bearer")).result_code,"OK",
      "PR05 prepare initial committed feedback");
    const approval=await approveErase(visit);
    let pending;
    await e.query("BEGIN");
    try {
      eq((await one(e,applySql,[approval])).outcome,"ERASED",
        "PR05 E first updates child in uncommitted XID");
      pending=rate(r1,visit,"browser");
      void pending.catch(()=>undefined);
      await blocked(observer,writerPid,ePid,
        "PR05 Guest waits for E privacy visit lock");
      await e.query("COMMIT");
      eq((await pending).result_code,"CONFLICT",
        "PR05 guest observes terminal child after E commits");
      await erasureState(visit,"PR05 erase-first");
      receipt.push({label:"PR05_ERASE_FIRST",ordering:"erase-first",
        outcome:"CONFLICT",parentCount:1,childCount:1});
    } finally {
      await e.query("ROLLBACK").catch(()=>undefined);
      if(pending) await Promise.allSettled([pending]);
    }
  }
  assert.equal(assertions,EXPECTED_ASSERTIONS,"DB07/PR05 counted assertion contract");
  assert.equal(receipt.length,EXPECTED_SCENARIOS,"DB07/PR05 scenario contract");
  console.log(JSON.stringify({result:"PASS",scope:"DB07/PR05",
    candidate:process.env.ISSUE463_P7_CANDIDATE,
    database:target.database,system:target.system,
    assertions,expectedAssertions:EXPECTED_ASSERTIONS,
    scenarios:receipt.length,expectedScenarios:EXPECTED_SCENARIOS,receipt}));
} catch(error) {
  console.error(JSON.stringify({result:"FAIL",scope:"DB07/PR05",
    candidate:process.env.ISSUE463_P7_CANDIDATE,
    database:target.database,system:target.system,
    assertions,expectedAssertions:EXPECTED_ASSERTIONS,
    scenarios:receipt.length,expectedScenarios:EXPECTED_SCENARIOS,
    errorLabel:error?.code==="ERR_ASSERTION"
      ?"ASSERTION_FAILED":"SQL_OR_SETUP_FAILED",
    code:typeof error?.code==="string" && /^[A-Z0-9]{5}$/.test(error.code)
      ?error.code:"NON_SQLSTATE"}));
  process.exitCode=1;
} finally {
  for(const client of clients) await client.query("ROLLBACK").catch(()=>undefined);
  for(const client of clients) await client.end().catch(()=>undefined);
}
