import {test} from "node:test";
import assert from "node:assert/strict";
import {generateKeyPairSync,sign} from "node:crypto";
import {releaseReceiptPayload,verifyRatingFeedbackReleaseReceipt} from "./rating-feedback-release-receipt.mjs";
import {readRatingFeedbackReleaseConfiguration} from "./rating-feedback-release-config.mjs";
import {assertReleaseMigrationHistory,readReleaseMigrationCatalog} from "./rating-feedback-release-history.mjs";
import {resolve} from "node:path";

const now=Date.parse("2026-11-29T00:00:00.000Z");
const digest="a".repeat(64);
const identifier="10000000-0000-4000-8000-000000000001";
const binding={
  database:"release_db",systemIdentifier:"7712310296557080617",
  revision:"a".repeat(40),migrationRole:"release_owner",runtimeRole:"release_runtime",
  migrationDigest:digest,
};
const receipt={
  version:1,...binding,ledgerId:identifier,ledgerEpoch:identifier,checkpointDigest:digest,
  providerEvidenceDigest:digest,restoreEvidenceDigest:digest,noticeEvidenceDigest:digest,
  operatorEvidenceDigest:digest,backupEvidenceDigest:digest,drainEvidenceDigest:digest,
  ownerApprovalId:identifier,issuedAt:new Date(now-1000).toISOString(),
  validUntil:new Date(now+60000).toISOString(),
};
const keys=generateKeyPairSync("ed25519");
const publicKey=keys.publicKey.export({format:"pem",type:"spki"});
const envelope=body=>({receipt:body,signature:sign(null,Buffer.from(releaseReceiptPayload(body)),
  keys.privateKey).toString("base64url")});

test("exact signed release receipt authenticates independent evidence and binding",()=>{
  assert.deepEqual(verifyRatingFeedbackReleaseReceipt(envelope(receipt),publicKey,binding,now),receipt);
});
test("stale, forged, wrong-key, wrong target and overlong attestation rejected",()=>{
  const valid=envelope(receipt);
  for(const mismatch of [{database:"other"},{systemIdentifier:"other"},{revision:"b".repeat(40)},
    {migrationRole:"other"},{runtimeRole:"other"},{migrationDigest:"b".repeat(64)}])
    assert.throws(()=>verifyRatingFeedbackReleaseReceipt(valid,publicKey,{...binding,...mismatch},now));
  assert.throws(()=>verifyRatingFeedbackReleaseReceipt(valid,publicKey,binding,now+60000));
  assert.throws(()=>verifyRatingFeedbackReleaseReceipt({...valid,receipt:{...receipt,
    providerEvidenceDigest:"b".repeat(64)}},publicKey,binding,now));
  assert.throws(()=>verifyRatingFeedbackReleaseReceipt(valid,generateKeyPairSync("ed25519")
    .publicKey.export({type:"spki",format:"pem"}),binding,now));
  assert.throws(()=>verifyRatingFeedbackReleaseReceipt(envelope({...receipt,
    validUntil:new Date(now+3600000).toISOString()}),publicKey,binding,now));
  assert.throws(()=>releaseReceiptPayload({...receipt,comment:"forbidden"}));
  assert.throws(()=>releaseReceiptPayload({...receipt,providerEvidenceDigest:"0".repeat(64)}));
});

const url=(role,password)=>"postgresql://"+role+":"+password+"@db.internal:5432/release_db";
const environment={
  NODE_ENV:"production",RATING_FEEDBACK_STAGE:"RELEASE",RATING_FEEDBACK_INSTALLED:"P5",
  OPTION_C_PROTECTED_CUTOVER:"1",OPTION_C_LEGACY_WORKERS_DRAINED:"1",
  MIGRATION_DATABASE_URL:url("release_owner","synthetic-owner")+"?sslmode=require&sslaccept=strict",
  DATABASE_URL:url("release_runtime","synthetic-runtime"),
  STAFF_AUTH_WRITER_DATABASE_URL:url("vaylet_staff_auth_writer","synthetic-staff"),
  MFA_WRITER_DATABASE_URL:url("vaylet_mfa_writer","synthetic-mfa"),
  MANAGEMENT_WRITER_DATABASE_URL:url("vaylet_management_writer","synthetic-management"),
  RATING_FEEDBACK_APPROVER_DATABASE_URL:url("vaylet_rating_feedback_privacy_approver","synthetic-a"),
  RATING_FEEDBACK_EXECUTOR_DATABASE_URL:url("vaylet_rating_feedback_privacy_executor","synthetic-e"),
  RATING_FEEDBACK_ATTESTED_DATABASE:binding.database,
  RATING_FEEDBACK_ATTESTED_SYSTEM_IDENTIFIER:binding.systemIdentifier,
  RATING_FEEDBACK_RELEASE_REVISION:binding.revision,
  RATING_FEEDBACK_RELEASE_RECEIPT_FILE:resolve("receipt.json"),
  RATING_FEEDBACK_RELEASE_TRUST_KEY_FILE:resolve("trust.pem"),
};
test("production configuration retains strict TLS, target and role isolation",()=>{
  const result=readRatingFeedbackReleaseConfiguration(environment);
  assert.equal(result.disposable,false);
  assert.equal(result.expectedDatabase,binding.database);
  for(const invalid of [{NODE_ENV:"test"},{RATING_FEEDBACK_STAGE:"P5_TEST"},
    {RATING_FEEDBACK_ATTESTED_DATABASE:"other"},
    {RATING_FEEDBACK_RELEASE_TRUST_KEY_FILE:"relative.pem"},
    {MIGRATION_DATABASE_URL:url("release_owner","synthetic-owner")},
    {RATING_FEEDBACK_EXECUTOR_DATABASE_URL:url("vaylet_rating_feedback_privacy_executor","synthetic-a")},
    {RATING_FEEDBACK_APPROVER_DATABASE_URL:url("release_runtime","synthetic-a")}])
    assert.throws(()=>readRatingFeedbackReleaseConfiguration({...environment,...invalid}));
});
test("real source migration catalog is exact and incomplete/modified history is denied",async()=>{
  const catalog=readReleaseMigrationCatalog();
  assert.ok(catalog.rows.length>=157);
  const rows=catalog.rows.map(x=>({migration_name:x.name,checksum:x.checksum,
    finished_at:new Date(now),rolled_back_at:null}));
  const fake=rows=>({query:async()=>({rowCount:rows.length,rows})});
  await assertReleaseMigrationHistory(fake(rows),catalog);
  await assert.rejects(assertReleaseMigrationHistory(fake(rows.slice(1)),catalog),/history mismatch/);
  await assert.rejects(assertReleaseMigrationHistory(fake([{...rows[0],checksum:digest},...rows.slice(1)]),catalog));
  await assert.rejects(assertReleaseMigrationHistory(fake([{...rows[0],finished_at:null},...rows.slice(1)]),catalog));
});
