// DB05/06: true concurrent PostgreSQL writer transactions on the exact P7 DB.
// Prime invokes after P2/P5_TEST grants; no runner, DDL, grants, or external DB.
import assert from "node:assert/strict";
import console from "node:console";
import process from "node:process";
import pg from "pg";
import { setTimeout as delay } from "node:timers/promises";
import { assertP7SqlTarget } from "../../../apps/api/tools/issue463-browser-proof-sql-target.mjs";
import { seedMixedRaceFixture } from "./issue463-p2-mixed-race-fixture.mjs";

const target=await assertP7SqlTarget();
// Count only successful eq()/waitBlocked() assertions; receipt guards below
// deliberately do not increment this number.
const EXPECTED_ASSERTIONS=101,EXPECTED_SCENARIOS=12;
const clients=[];
let assertions=0;
const receipt=[];
function eq(actual,expected,label) {
  assert.deepEqual(actual,expected,label);
  assertions++;
}
async function connect(key) {
  const client=new pg.Client({connectionString:process.env[key],
    connectionTimeoutMillis:5000});
  await client.connect();
  clients.push(client);
  await client.query("SET statement_timeout='8000ms'");
  return client;
}
const one=async(c,sql,args=[]) => (await c.query(sql,args)).rows[0];
const sql={
  bearer4:"SELECT * FROM public.guest_rating_submit($1::text,$2::int,$3::text,$4::uuid)",
  browser4:"SELECT * FROM public.guest_browser_rating_submit($1::text,$2::int,$3::text,$4::uuid)",
  legacy2:"SELECT * FROM public.guest_rating_submit($1::text,$2::int)",
};
function request(kind,visit,rating,comment) {
  return {query:sql[kind],args:kind==="legacy2"
    ? [visit.bearer,rating]
    : [kind==="browser4"?visit.browser:visit.bearer,rating,comment,visit.id]};
}
async function waitBlocked(observer,waiter,blockers,label) {
  let blocked=[];
  for(let n=0;n<45;n++) {
    blocked=(await one(observer,"SELECT pg_blocking_pids($1) AS pids",
      [waiter])).pids;
    if(blocked.some(id=>blockers.includes(id))) break;
    await delay(50);
  }
  assert.ok(blocked.some(id=>blockers.includes(id)),label);
  assertions++;
}
const cases=[
  ["BROWSER4_BROWSER4_IDENTICAL","browser4","browser4",5,5,
    "Same\r\nline","Same\nline","OK","OK","Same\nline"],
  ["BEARER4_BROWSER4_IDENTICAL","bearer4","browser4",5,5,
    "Same pair","Same pair","OK","OK","Same pair"],
  ["BROWSER4_BEARER4_IDENTICAL","browser4","bearer4",5,5,
    "Same pair","Same pair","OK","OK","Same pair"],
  ["LEGACY2_BEARER4_NULL_IDENTICAL","legacy2","bearer4",4,4,
    null,null,"OK","OK",null],
  ["BEARER4_LEGACY2_NULL_IDENTICAL","bearer4","legacy2",4,4,
    null,null,"OK","OK",null],
  ["LEGACY2_BROWSER4_NULL_IDENTICAL","legacy2","browser4",4,4,
    null,null,"OK","OK",null],
  ["BROWSER4_BROWSER4_COMMENT_CONFLICT","browser4","browser4",5,5,
    "Winner text","Losing text","OK","CONFLICT","Winner text"],
  ["BEARER4_BROWSER4_STARS_CONFLICT","bearer4","browser4",4,5,
    "Winner text","Winner text","OK","CONFLICT","Winner text"],
  ["BROWSER4_BEARER4_COMMENT_CONFLICT","browser4","bearer4",5,5,
    "Winner text","Different text","OK","CONFLICT","Winner text"],
  ["LEGACY2_BEARER4_NULL_CONFLICT","legacy2","bearer4",4,5,
    null,null,"OK","CONFLICT",null],
  ["BEARER4_LEGACY2_NULL_CONFLICT","bearer4","legacy2",4,5,
    null,null,"OK","CONFLICT",null],
  ["BROWSER4_LEGACY2_NULL_CONFLICT","browser4","legacy2",4,5,
    null,null,"OK","CONFLICT",null],
];
let m,r1,r2,observer,approver;
try {
  m=await connect("MIGRATION_DATABASE_URL");
  r1=await connect("DATABASE_URL");
  r2=await connect("DATABASE_URL");
  observer=await connect("MIGRATION_DATABASE_URL");
  approver=await connect("RATING_FEEDBACK_APPROVER_DATABASE_URL");
  const identity=await one(m,`SELECT current_database() AS db,
    current_user AS principal,system_identifier::text AS sid,
    current_setting('server_version_num')::int AS pg FROM pg_control_system()`);
  eq(identity,{db:target.database,principal:"issue463_p7_migrator",
    sid:target.system,pg:170011},"attested PG17 identity");
  for(const client of [r1,r2])
    eq((await one(client,"SELECT current_user AS role")).role,
      "issue463_p7_runtime","both SQL callers restricted");
  eq((await one(r1,"SELECT public.rating_feedback_is_protected() AS ready")).ready,
    true,"P5_TEST is protected");
  const fixture=await seedMixedRaceFixture(m,approver);
  const blockerPid=(await one(m,"SELECT pg_backend_pid() AS pid")).pid;
  const firstPid=(await one(r1,"SELECT pg_backend_pid() AS pid")).pid;
  const secondPid=(await one(r2,"SELECT pg_backend_pid() AS pid")).pid;
  eq(new Set([blockerPid,firstPid,secondPid]).size,3,
    "distinct PostgreSQL lock participants");
  for(const [label,firstMode,secondMode,stars1,stars2,
    comment1,comment2,code1,code2,expectedText] of cases) {
    const visit=await fixture.visit();
    const browser=await one(m,`SELECT result_code,valet_session_id
      FROM public.guest_browser_resolve($1::text,TRUE)`,[visit.browser]);
    eq([browser.result_code,browser.valet_session_id],["OK",visit.id],
      label+" browser credential resolves persisted visit");
    const bearer=await one(m,`SELECT
      customer_access_token_hash=public.guest_browser_hash_secret($2) AS matched,
      customer_access_consumed_at IS NULL AS unconsumed
      FROM public.valet_sessions WHERE id=$1`,[visit.id,visit.bearer]);
    eq(bearer,{matched:true,unconsumed:true},
      label+" test-only concurrent legacy access");
    let p1,p2,committed=false;
    await m.query("BEGIN");
    try {
      await m.query(`SELECT id FROM public.valet_sessions
        WHERE id=$1 FOR UPDATE`,[visit.id]);
      const first=request(firstMode,visit,stars1,comment1);
      p1=one(r1,first.query,first.args);
      void p1.catch(()=>undefined);
      await waitBlocked(observer,firstPid,[blockerPid],
        label+" first writer waits on exact visit lock");
      const second=request(secondMode,visit,stars2,comment2);
      p2=one(r2,second.query,second.args);
      void p2.catch(()=>undefined);
      await waitBlocked(observer,secondPid,[blockerPid,firstPid],
        label+" second writer queues behind visit lock");
      await m.query("COMMIT");
      committed=true;
      const [firstResult,secondResult]=await Promise.all([p1,p2]);
      eq([firstResult.result_code,secondResult.result_code],[code1,code2],
        label+" deterministic shared visit lock result");
      eq(firstResult.valet_session_id,visit.id,
        label+" winner exact visit");
      if(code2==="OK") {
        eq([firstResult.rated_at?.valueOf(),secondResult.rated_at?.valueOf()],
          [firstResult.rated_at.valueOf(),firstResult.rated_at.valueOf()],
          label+" identical retry preserves original rated_at");
      } else {
        eq([secondResult.rating,secondResult.rated_at],[null,null],
          label+" conflict hides original value and timestamp");
      }
      const persisted=await one(m,`SELECT
        (SELECT count(*)::int FROM public.guest_ratings
          WHERE valet_session_id=$1) AS parents,
        (SELECT count(*)::int FROM public.guest_rating_comments
          WHERE valet_session_id=$1) AS children,
        (SELECT rating FROM public.guest_ratings
          WHERE valet_session_id=$1) AS rating,
        (SELECT rated_at FROM public.guest_ratings
          WHERE valet_session_id=$1) AS rated_at,
        (SELECT comment_text FROM public.guest_rating_comments
          WHERE valet_session_id=$1) AS comment`,[visit.id]);
      eq(persisted,{parents:1,children:expectedText===null?0:1,
        rating:stars1,rated_at:firstResult.rated_at,comment:expectedText},
      label+" one atomic immutable parent/child and canonical content");
      receipt.push({label,firstMode,secondMode,codes:[code1,code2],
        parentCount:1,childCount:expectedText===null?0:1,
        sameTimestamp:code2==="OK"});
    } finally {
      if(!committed) await m.query("ROLLBACK").catch(()=>undefined);
      await Promise.allSettled([p1,p2].filter(Boolean));
    }
  }
  assert.equal(assertions,EXPECTED_ASSERTIONS,"DB05/06 counted assertion contract");
  assert.equal(receipt.length,EXPECTED_SCENARIOS,"DB05/06 scenario contract");
  console.log(JSON.stringify({result:"PASS",scope:"DB05/DB06",
    candidate:process.env.ISSUE463_P7_CANDIDATE,
    database:target.database,system:target.system,
    assertions,expectedAssertions:EXPECTED_ASSERTIONS,
    scenarios:receipt.length,expectedScenarios:EXPECTED_SCENARIOS,receipt}));
} catch(error) {
  console.error(JSON.stringify({result:"FAIL",scope:"DB05/DB06",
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
