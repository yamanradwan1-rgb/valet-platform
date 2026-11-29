import {test} from "node:test";
import assert from "node:assert/strict";
import {readRatingFeedbackReleaseConfiguration} from "./rating-feedback-release-config.mjs";
import {assertReleaseMigrationHistory,readReleaseMigrationCatalog} from "./rating-feedback-release-history.mjs";

const url=(role,password)=>"postgresql://"+role+":"+password+"@db.internal:5432/release_db";
const env={
  NODE_ENV:"production",RATING_FEEDBACK_STAGE:"RELEASE",RATING_FEEDBACK_INSTALLED:"P5",
  RATING_FEEDBACK_RELEASE_APPROVED:"1",
  OPTION_C_PROTECTED_CUTOVER:"1",OPTION_C_LEGACY_WORKERS_DRAINED:"1",
  MIGRATION_DATABASE_URL:url("release_owner","synthetic-owner")+"?sslmode=require&sslaccept=strict",
  DATABASE_URL:url("release_runtime","synthetic-runtime"),
  STAFF_AUTH_WRITER_DATABASE_URL:url("vaylet_staff_auth_writer","synthetic-staff"),
  MFA_WRITER_DATABASE_URL:url("vaylet_mfa_writer","synthetic-mfa"),
  MANAGEMENT_WRITER_DATABASE_URL:url("vaylet_management_writer","synthetic-management"),
  RATING_FEEDBACK_APPROVER_DATABASE_URL:url("vaylet_rating_feedback_privacy_approver","synthetic-a"),
  RATING_FEEDBACK_EXECUTOR_DATABASE_URL:url("vaylet_rating_feedback_privacy_executor","synthetic-e"),
  RATING_FEEDBACK_ATTESTED_DATABASE:"release_db",
  RATING_FEEDBACK_ATTESTED_SYSTEM_IDENTIFIER:"7712310296557080617",
  RATING_FEEDBACK_RELEASE_REVISION:"a".repeat(40),
};
test("explicit production RELEASE requires approval, target and isolated credentials",()=>{
  const result=readRatingFeedbackReleaseConfiguration(env);
  assert.equal(result.disposable,false);
  assert.equal(result.releaseApproved,true);
  assert.equal(result.expectedDatabase,"release_db");
  for(const invalid of [{NODE_ENV:"test"},{RATING_FEEDBACK_STAGE:"P5_TEST"},
    {RATING_FEEDBACK_RELEASE_APPROVED:undefined},{RATING_FEEDBACK_RELEASE_APPROVED:"0"},
    {RATING_FEEDBACK_ATTESTED_DATABASE:"other"},{RATING_FEEDBACK_RELEASE_REVISION:"bad"},
    {RATING_FEEDBACK_ATTESTED_SYSTEM_IDENTIFIER:"bad"},{OPTION_C_LEGACY_WORKERS_DRAINED:"0"},
    {MIGRATION_DATABASE_URL:url("release_owner","synthetic-owner")},
    {RATING_FEEDBACK_EXECUTOR_DATABASE_URL:url("vaylet_rating_feedback_privacy_executor","synthetic-a")},
    {RATING_FEEDBACK_APPROVER_DATABASE_URL:url("release_runtime","synthetic-a")}])
    assert.throws(()=>readRatingFeedbackReleaseConfiguration({...env,...invalid}));
});
test("exact migration history rejects missing, changed, incomplete and rolled back entries",async()=>{
  const catalog=readReleaseMigrationCatalog();
  assert.equal(catalog.rows.length,157);
  const rows=catalog.rows.map(x=>({migration_name:x.name,checksum:x.checksum,
    finished_at:new Date(),rolled_back_at:null}));
  const fake=rows=>({query:async()=>({rowCount:rows.length,rows})});
  await assertReleaseMigrationHistory(fake(rows),catalog);
  await assert.rejects(assertReleaseMigrationHistory(fake(rows.slice(1)),catalog),/history mismatch/);
  await assert.rejects(assertReleaseMigrationHistory(fake([{...rows[0],checksum:"a".repeat(64)},...rows.slice(1)]),catalog));
  await assert.rejects(assertReleaseMigrationHistory(fake([{...rows[0],finished_at:null},...rows.slice(1)]),catalog));
  await assert.rejects(assertReleaseMigrationHistory(fake([{...rows[0],rolled_back_at:new Date()},...rows.slice(1)]),catalog));
});
