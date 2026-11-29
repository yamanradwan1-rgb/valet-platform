import assert from "node:assert/strict";
import {test} from "node:test";
import {runRatingFeedbackReleaseTransaction} from "./rating-feedback-provision-transaction.mjs";
import {feedbackRoutines} from "./rating-feedback-stage-contract.mjs";

const requested=Object.freeze({
  stage:"RELEASE",installed:"P5",disposable:false,releaseApproved:true,
  migrationRole:"release_migrator",runtimeRole:"release_runtime",
  expectedDatabase:"release_db",expectedSystemIdentifier:"7712310296557080617",
  releaseRevision:"a".repeat(40),approverPassword:"synthetic-a",executorPassword:"synthetic-e",
});
const identity={
  database:requested.expectedDatabase,system_id:requested.expectedSystemIdentifier,
  principal:requested.migrationRole,login:requested.migrationRole,
  recovery:false,version:170011,owns_database:true,rolcreaterole:true,
  rolsuper:false,rolinherit:false,rolreplication:false,rolbypassrls:false,
};
function harness({phase="PROTECTED",before="PREPARE",tls=true,row=identity,failAt}={}){
  const events=[],grants=[];
  const boundary={phase,backend_pid:416,full_xid:"722"};
  const client={async query(sql){
    events.push(sql);
    if(sql.includes("FROM pg_stat_ssl"))
      return {rowCount:1,rows:[{ssl:tls,version:"TLSv1.3"}]};
    if(sql.includes("pg_control_system"))
      return {rowCount:1,rows:[row]};
    return {rowCount:0,rows:[]};
  }};
  const dependencies={
    async lockBoundary(){events.push("LOCK");return boundary;},
    async assertSameTransaction(){events.push("SAME_XID");},
    async readStage(){return before;},
    async verifyAcl(_,context){events.push("ACL:"+context.stage);},
    async formatted(_,sql,args){
      events.push(sql);
      if(sql.startsWith("GRANT EXECUTE")){
        grants.push({sql,args});
        if(grants.length===failAt)throw Error("synthetic grant failure");
      }
    },
  };
  const admit=async(binding)=>{
    assert.deepEqual(binding,{
      database:requested.expectedDatabase,systemIdentifier:requested.expectedSystemIdentifier,
      revision:requested.releaseRevision,migrationRole:requested.migrationRole,
      runtimeRole:requested.runtimeRole,
    });
    events.push("ADMITTED");
    return true;
  };
  return {client,dependencies,events,grants,admit};
}
test("RELEASE atomically grants exact P2 and P5 inventory after verified admission",async()=>{
  const h=harness();
  assert.deepEqual(await runRatingFeedbackReleaseTransaction(
    h.client,requested,h.admit,h.dependencies),{phase:"PROTECTED",stage:"RELEASE"});
  assert.equal(h.events[0],"BEGIN");
  assert.equal(h.events.at(-1),"COMMIT");
  assert.equal(h.events.filter(x=>x==="COMMIT").length,1);
  assert.equal(h.grants.length,10);
  assert.deepEqual(new Set(h.grants.map(x=>x.sql.split("FUNCTION ")[1].split(" TO ")[0])),
    new Set(Object.values(feedbackRoutines)));
  assert.ok(h.events.indexOf("ACL:PREPARE")<h.events.indexOf("ADMITTED"));
  assert.ok(h.events.indexOf("ADMITTED")<h.events.findIndex(x=>x.startsWith("GRANT")));
  assert.ok(h.events.indexOf("ACL:RELEASE")<h.events.indexOf("COMMIT"));
  assert.equal(h.events.some(x=>x.includes("GRANT OPTION")||x.includes("TO PUBLIC")),false);
});
test("invalid approval or missing verifier never starts a transaction",async()=>{
  for(const invalid of [{releaseApproved:false},{disposable:true},{installed:"P2"},
    {releaseRevision:"invalid"}]){
    const h=harness();
    await assert.rejects(runRatingFeedbackReleaseTransaction(
      h.client,{...requested,...invalid},h.admit,h.dependencies));
    assert.deepEqual(h.events,[]);
  }
  const h=harness();
  await assert.rejects(runRatingFeedbackReleaseTransaction(h.client,requested,undefined,h.dependencies));
  assert.deepEqual(h.events,[]);
});
test("TLS, target, role, phase, active or partial grant mismatch cannot activate",async()=>{
  for(const invalid of [{tls:false},{row:{...identity,rolsuper:true}},
    {row:{...identity,system_id:"9999999999999999999"}},{phase:"LEGACY"},
    {before:"P2_TEST"},{before:"P5_TEST"}]){
    const h=harness(invalid);
    await assert.rejects(runRatingFeedbackReleaseTransaction(
      h.client,requested,h.admit,h.dependencies));
    assert.equal(h.grants.length,0);
    assert.equal(h.events.at(-1),"ROLLBACK");
  }
});
test("missing operational evidence and failed P5 grant fail closed",async()=>{
  for(const rejected of [async()=>false,async()=>undefined,async()=>{throw Error("no evidence");}]){
    const h=harness();
    await assert.rejects(runRatingFeedbackReleaseTransaction(
      h.client,requested,rejected,h.dependencies));
    assert.equal(h.grants.length,0);
    assert.equal(h.events.at(-1),"ROLLBACK");
  }
  const h=harness({failAt:10});
  await assert.rejects(runRatingFeedbackReleaseTransaction(
    h.client,requested,h.admit,h.dependencies),/synthetic grant failure/);
  assert.equal(h.events.at(-1),"ROLLBACK");
  assert.equal(h.events.includes("COMMIT"),false);
});
