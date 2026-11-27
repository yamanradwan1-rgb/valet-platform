import assert from "node:assert/strict";
import { test } from "vitest";
import { appendDispositionIntent } from
  "../src/modules/guest-access/rating-disposition-ledger-protocol";
import { prepareQuarantinedRestore, replayInQuarantine } from
  "../src/modules/guest-access/rating-disposition-ledger-restore";
import { fixture, intent, receipt } from "./rating-disposition-ledger-fixture.mjs";
import { recordCompleted, fakeRestoreTarget } from
  "./rating-disposition-ledger-restore-fixture.mjs";

const blocked=(reason:string)=>(value:unknown)=>
  value instanceof Error && "reason" in value && value.reason===reason;

test("witnessed original ERASE receipt derives exact historical metadata",async()=>{
  const {store,crypt,anchor}=await fixture();
  await recordCompleted(store,crypt,anchor,"ERASE","ERASED");
  const plan=await prepareQuarantinedRestore(store,crypt,anchor);
  const item=plan.historicalErases[0];
  assert.ok(item);
  assert.equal(item.action,"ERASE");
  assert.equal(item.outcome,"ERASED");
  assert.equal(item.approvedBy,intent().approvedBy);
  assert.equal(item.executedBy,receipt().executorId);
  assert.equal(item.approvedAt,intent().approvedAt);
  assert.equal(item.validUntil,intent().validUntil);
  assert.equal(item.executedAt,receipt().executedAt);
  const target=fakeRestoreTarget();
  const original=target.eraseTextAndKeepTombstone;
  let provenance=false;
  target.eraseTextAndKeepTombstone=async(v,signed)=>{
    provenance=!!signed && signed.approvalId===item.approvalId &&
      signed.executedAt===item.executedAt;
    return original(v);
  };
  assert.deepEqual(await replayInQuarantine(store,crypt,anchor,target),
    {replayVerified:true,admission:"DENY"});
  assert.equal(provenance,true);
});

test("expired TODAY is not a new authorization; signed old execution may replay",async()=>{
  const {store,crypt,anchor}=await fixture();
  const old=new Date(Date.now()-90000).toISOString();
  const approvedAt=new Date(Date.now()-120000).toISOString();
  const executedAt=new Date(Date.now()-100000).toISOString();
  const recordedAt=new Date(Date.now()-105000).toISOString();
  const initial=intent({approvedAt,validUntil:old,recordedAt});
  const signed=await appendDispositionIntent(store,crypt,anchor,initial);
  const {appendDispositionReceipt}=await import(
    "../src/modules/guest-access/rating-disposition-ledger-protocol");
  const complete=receipt({
    intentEventId:initial.eventId,
    executedAt,
    recordedAt:new Date(Date.now()-95000).toISOString(),
  });
  await appendDispositionReceipt(store,crypt,anchor,complete,{
    confirmCommitted:async()=>true,
  });
  const plan=await prepareQuarantinedRestore(store,crypt,anchor);
  assert.equal(plan.historicalErases[0]?.validUntil,old);
  assert.equal(plan.historicalErases[0]?.executedAt,executedAt);
  assert.equal(signed.event.kind,"INTENT");
});

test("independently signed but outside original approval expiry is NOT historical authority",async()=>{
  const {store,crypt,anchor}=await fixture();
  const original=intent();
  const evidence=receipt({executedAt:new Date(Date.parse(original.validUntil)+1000).toISOString(),
    recordedAt:new Date(Date.parse(original.validUntil)+2000).toISOString()});
  await appendDispositionIntent(store,crypt,anchor,original);
  const {appendDispositionReceipt}=await import(
    "../src/modules/guest-access/rating-disposition-ledger-protocol");
  await appendDispositionReceipt(store,crypt,anchor,evidence,{
    confirmCommitted:async()=>true,
  });
  await assert.rejects(prepareQuarantinedRestore(store,crypt,anchor),
    blocked("UNVERIFIED_SQL_RECEIPT"));
});

test("unsigned pending intent never supplies history; RELEASE->ERASED needs separate case path",async()=>{
  const first=await fixture();
  await appendDispositionIntent(first.store,first.crypt,first.anchor,intent());
  await assert.rejects(prepareQuarantinedRestore(first.store,first.crypt,first.anchor),
    blocked("UNRESOLVED_INTENT"));
  const second=await fixture();
  await recordCompleted(second.store,second.crypt,second.anchor,"HOLD","HELD","7");
  await recordCompleted(second.store,second.crypt,second.anchor,"RELEASE","ERASED","9");
  const plan=await prepareQuarantinedRestore(second.store,second.crypt,second.anchor);
  assert.deepEqual(plan.historicalErases,[null]);
});
