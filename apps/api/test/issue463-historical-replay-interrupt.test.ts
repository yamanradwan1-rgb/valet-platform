import assert from "node:assert/strict";
import { test } from "vitest";
import {
  appendDispositionIntent, appendDispositionReceipt,
} from "../src/modules/guest-access/rating-disposition-ledger-protocol";
import { prepareQuarantinedRestore, replayInQuarantine } from
  "../src/modules/guest-access/rating-disposition-ledger-restore";
import { fixture, intent, receipt } from "./rating-disposition-ledger-fixture.mjs";
import { createIsolatedHistoricalErasureReplay } from "./issue463-browser-historical-replay";
import { SimulatedQuarantineTransaction, type Fault } from
  "./issue463-historical-replay-fault-fixture";
import type { HistoricalCommittedErasure } from
  "../src/modules/guest-access/rating-disposition-ledger-restore-history";

const A="vaylet_rating_feedback_privacy_approver";
const E="vaylet_rating_feedback_privacy_executor";
const time=(agoMs:number)=>new Date(Date.now()-agoMs).toISOString();
type Ledger=Awaited<ReturnType<typeof fixture>>;

async function signedErasure() {
  const ledger=await fixture();
  const original=intent({
    approvedBy:A,approvedAt:time(180_000),
    recordedAt:time(175_000),validUntil:time(90_000),
  });
  await appendDispositionIntent(ledger.store,ledger.crypt,ledger.anchor,original);
  await appendDispositionReceipt(ledger.store,ledger.crypt,ledger.anchor,
    receipt({
      executorId:E,executedAt:time(150_000),recordedAt:time(145_000),
    }),{confirmCommitted:async()=>true});
  const plan=await prepareQuarantinedRestore(
    ledger.store,ledger.crypt,ledger.anchor);
  assert.equal(plan.historicalErases.length,1);
  const proof=plan.historicalErases[0];
  assert.ok(proof);
  assert.equal(proof.action,"ERASE");
  assert.ok(Date.parse(proof.validUntil)<Date.now());
  return {ledger,proof};
}
function runner(ledger:Ledger,proof:HistoricalCommittedErasure,
  sql=new SimulatedQuarantineTransaction(proof)) {
  const apply=createIsolatedHistoricalErasureReplay({
    ...ledger,verifier:ledger.crypt,
    migration:sql.client,assertQuarantined:()=>sql.assertQuarantined(),
  });
  return {apply,sql};
}

test("interrupted child mutation rolls back text and command in the SAME XID",async()=>{
  const {ledger,proof}=await signedErasure();
  const {apply,sql}=runner(ledger,proof);
  sql.fault="AFTER_CHILD";
  assert.equal(await apply(proof),"UNKNOWN");
  assert.equal(sql.sqlWrites,2);
  assert.equal(sql.child?.state,"PRESENT");
  assert.equal(sql.command?.completed_at,null);
  assert.equal(sql.inTransaction,false);
  assert.ok(sql.queries.includes("ROLLBACK"));
  sql.fault=null;
  assert.equal(await apply(proof),"APPLIED");
  assert.equal(sql.child?.state,"ERASED");
  assert.equal(sql.child?.erased_at?.toISOString(),proof.executedAt);
  assert.equal((sql.command?.completed_at as Date | null)?.toISOString(),
    proof.executedAt);
  assert.equal(await apply(proof),"ALREADY");
  assert.ok(Date.parse(proof.validUntil)<Date.now());
});

test.each(["BEFORE_COMMIT","COMMIT_ACK_LOST",
  "AFTER_COMMIT_QUARANTINE"] as Fault[])(
  "interrupted recovery %s is UNKNOWN; exact signed retry reconciles",async(fault)=>{
    const {ledger,proof}=await signedErasure();
    const {apply,sql}=runner(ledger,proof);
    sql.fault=fault;
    assert.equal(await apply(proof),"UNKNOWN");
    if(fault==="BEFORE_COMMIT") {
      assert.equal(sql.child?.state,"PRESENT");
      assert.equal(sql.command?.completed_at,null);
      assert.ok(sql.queries.includes("ROLLBACK"));
    } else {
      assert.equal(sql.child?.state,"ERASED");
      assert.equal(sql.command?.completed_at?.toISOString(),proof.executedAt);
    }
    sql.fault=null;
    assert.equal(await apply(proof),fault==="BEFORE_COMMIT"?"APPLIED":"ALREADY");
    assert.equal(await apply(proof),"ALREADY");
    assert.equal(sql.child?.erased_at?.toISOString(),proof.executedAt);
  },
);

test("ROLLBACK failure is a hard failure and closes isolated SQL connection",async()=>{
  const {ledger,proof}=await signedErasure();
  const {apply,sql}=runner(ledger,proof);
  sql.fault="ROLLBACK_LOST";
  sql.mutateCommand(c=>{c.approved_by="other-approver";});
  await assert.rejects(apply(proof),/rollback was not verified/);
  assert.equal(sql.closed,true);
  assert.equal(sql.child?.state,"PRESENT");
  assert.equal(sql.command?.completed_at,null);
});

test.each(["AFTER_LOCK","WRONG_P_ROLE"] as Fault[])(
  "%s fails closed with transaction rollback and no mutation",async(fault)=>{
    const {ledger,proof}=await signedErasure();
    const {apply,sql}=runner(ledger,proof);
    sql.fault=fault;
    assert.equal(await apply(proof),"UNKNOWN");
    assert.equal(sql.sqlWrites,0);
    assert.equal(sql.command?.completed_at??null,null);
    assert.equal(sql.child?.state,"PRESENT");
    assert.ok(sql.queries.includes("ROLLBACK"));
  },
);

test("missing signed receipt, truncated ledger, bad metadata, bad head deny BEFORE SQL",async()=>{
  const variants=["INTENT_ONLY","TRUNCATED","TAMPERED","BAD_CHECKPOINT",
    "BAD_WITNESS","HEAD_ROLLBACK","EVENTS_UNAVAILABLE",
    "LEDGER_UNAVAILABLE"] as const;
  for(const mode of variants) {
    const {ledger,proof}=await signedErasure();
    const {apply,sql}=runner(ledger,proof);
    if(mode==="INTENT_ONLY") {
      const unresolved=await fixture();
      await appendDispositionIntent(unresolved.store,unresolved.crypt,
        unresolved.anchor,intent({
          approvedBy:A,approvedAt:time(180_000),
          recordedAt:time(170_000),validUntil:time(60_000),
        }));
      const pending=runner(unresolved,proof,sql);
      assert.equal(await pending.apply(proof),"UNKNOWN");
    } else {
      if(mode==="TRUNCATED") ledger.store.events.pop();
      if(mode==="TAMPERED") ledger.store.events[1]={
        ...ledger.store.events[1]!,
        caseId:"00000000-0000-4000-8000-000000000001",
      };
      if(mode==="BAD_CHECKPOINT") ledger.store.head={
        ...ledger.store.head,signature:"invalid",
      };
      if(mode==="BAD_WITNESS") ledger.anchor.witness.minimum={
        ...ledger.anchor.witness.minimum,signature:"invalid",
      };
      if(mode==="HEAD_ROLLBACK") ledger.store.head=ledger.anchor.minimum;
      if(mode==="EVENTS_UNAVAILABLE") ledger.store.failure="READ_UNAVAILABLE";
      if(mode==="LEDGER_UNAVAILABLE") ledger.store.failure="HEAD_UNAVAILABLE";
      assert.equal(await apply(proof),"UNKNOWN");
    }
    assert.equal(sql.queries.length,0);
    assert.equal(sql.sqlWrites,0);
  }
});

test("already ERASED SQL row without original signed completion remains DENIED",async()=>{
  const {proof}=await signedErasure();
  const pending=await fixture();
  await appendDispositionIntent(pending.store,pending.crypt,pending.anchor,
    intent({
      approvedBy:A,approvedAt:proof.approvedAt,
      recordedAt:new Date(Date.parse(proof.approvedAt)+1000).toISOString(),
      validUntil:proof.validUntil,
    }));
  const {apply,sql}=runner(pending,proof);
  sql.mutateChild(c=>{
    c.state="ERASED";c.erased_at=new Date(proof.executedAt);
  });
  sql.mutateCommand(c=>{
    c.completed_at=new Date(proof.executedAt);c.executed_by=E;c.outcome="ERASED";
  });
  assert.equal(await apply(proof),"UNKNOWN");
  assert.equal(sql.queries.length,0);
  assert.equal(sql.child?.state,"ERASED");
});

test("all signed metadata binding fields reject caller fabrication before any SQL",async()=>{
  const {ledger,proof}=await signedErasure();
  const substitutions=[
    {organizationId:"00000000-0000-4000-8000-000000000001"},
    {locationId:"00000000-0000-4000-8000-000000000002"},
    {visitId:"00000000-0000-4000-8000-000000000003"},
    {caseId:"00000000-0000-4000-8000-000000000004"},
    {approvalId:"00000000-0000-4000-8000-000000000005"},
    {commandId:"00000000-0000-4000-8000-000000000006"},
    {approvedAt:time(200_000)},
    {validUntil:time(5_000)},
    {executedAt:time(140_000)},
    {approvedBy:"other-approver"},
    {executedBy:"other-executor"},
    {action:"RELEASE" as const},
    {outcome:"HELD" as const},
  ];
  for(const change of substitutions) {
    const {apply,sql}=runner(ledger,proof);
    assert.equal(await apply({...proof,...change} as HistoricalCommittedErasure),
      "UNKNOWN",JSON.stringify(change));
    assert.equal(sql.sqlWrites,0,JSON.stringify(change));
  }
});

test("original SQL identity and row mismatches reject without new approval",async()=>{
  const cases=[
    (sql:SimulatedQuarantineTransaction)=>sql.removeCommand(),
    (sql:SimulatedQuarantineTransaction)=>sql.removeChild(),
    (sql:SimulatedQuarantineTransaction)=>sql.mutateCommand(c=>{
      c.approved_at=new Date(c.approved_at.getTime()+1000);
    }),
    (sql:SimulatedQuarantineTransaction)=>sql.mutateCommand(c=>{
      c.valid_until=new Date(c.valid_until.getTime()+1000);
    }),
    (sql:SimulatedQuarantineTransaction)=>sql.mutateCommand(c=>{
      c.action="RELEASE";
    }),
    (sql:SimulatedQuarantineTransaction)=>sql.mutateCommand(c=>{
      c.approved_by="foreign-approver";
    }),
    (sql:SimulatedQuarantineTransaction)=>sql.mutateCommand(c=>{
      c.case_id="00000000-0000-4000-8000-000000000007";
    }),
    (sql:SimulatedQuarantineTransaction)=>sql.mutateChild(c=>{
      c.state="HELD";c.hold_case_id="00000000-0000-4000-8000-000000000008";
    }),
  ];
  for(const change of cases) {
    const {ledger,proof}=await signedErasure();
    const {apply,sql}=runner(ledger,proof);
    change(sql);
    assert.equal(await apply(proof),"UNKNOWN");
    assert.equal(sql.sqlWrites,0);
    assert.equal(sql.command?.completed_at??null,null);
    assert.equal(sql.inTransaction,false);
  }
});

test("signed committed ORIGINAL expiry is not extended; RELEASE cannot become ERASE",async()=>{
  const {ledger,proof}=await signedErasure();
  const {apply,sql}=runner(ledger,proof);
  assert.ok(Date.parse(proof.validUntil)<Date.now());
  assert.equal(await apply({...proof,
    executedAt:new Date(Date.parse(proof.validUntil)+1000).toISOString()}),
    "UNKNOWN");
  assert.equal(await apply({...proof,action:"RELEASE"} as unknown as
    HistoricalCommittedErasure),"UNKNOWN");
  assert.equal(sql.sqlWrites,0);
  assert.equal(await apply(proof),"APPLIED");
  assert.equal(sql.command?.valid_until.toISOString(),proof.validUntil);
});

test("restore coordinator keeps admission DENY if SQL interrupted after first write",async()=>{
  const {ledger,proof}=await signedErasure();
  const {apply,sql}=runner(ledger,proof);
  sql.fault="AFTER_CHILD";
  await assert.rejects(replayInQuarantine(
    ledger.store,ledger.crypt,ledger.anchor,{
      keepAllFeedbackTrafficClosed:async()=>sql.assertQuarantined(),
      eraseTextAndKeepTombstone:async(_,history)=>apply(history??null),
      verifyTerminalErased:async()=>sql.child?.state==="ERASED",
      verifyNoVisibleText:async()=>sql.child?.state==="ERASED",
      suppressHeldText:async()=> "UNKNOWN",
      reconcileHeldPending:async()=> "UNKNOWN",
      reconcileHistoricalRelease:async()=> "UNKNOWN",
      verifyClosedNoRecord:async()=>({
        exactCommittedCase:false,original24hWindowClosed:false,ratingAbsent:false}),
      verifyFencedNoOpClosure:async()=> "UNKNOWN",
      recomputeExpiredTextFromServerTime:async()=> "UNKNOWN",
    }),error=>error instanceof Error && "reason" in error &&
      error.reason==="UNRESOLVED_INTENT");
  assert.equal(sql.child?.state,"PRESENT");
  assert.equal(sql.command?.completed_at,null);
});
