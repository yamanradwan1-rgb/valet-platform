import assert from "node:assert/strict";
import { test } from "node:test";
import { oldApiEnv } from "./issue463-w20-old-binary.mjs";
import { oldStaffPushEnvironment } from "./issue463-w20-old-staff-push-env.mjs";

const database = "issue463_p7_aaaaaaaaaaaa";
const at = (role, secret) =>
  `postgresql://${role}:${secret}@127.0.0.1:57812/${database}`;
const fixture = {
  MIGRATION_DATABASE_URL: at("issue463_p7_migrator", "MigratorSecret"),
  DATABASE_URL: at("issue463_p7_runtime", "RuntimeSecret"),
  STAFF_AUTH_WRITER_DATABASE_URL: at("vaylet_staff_auth_writer", "StaffSecret"),
  MANAGEMENT_WRITER_DATABASE_URL: at("vaylet_management_writer", "ManagementSecret"),
  ANTI_ABUSE_HMAC_SECRET_B64URL: "a".repeat(43),
  ANTI_ABUSE_SQL_PROOF_SECRET_B64URL: "b".repeat(43),
};

test("W20 old full AppModule receives only isolated R, Staff and Management credentials", () => {
  const env = oldApiEnv(fixture, 57819, "C:/synthetic-old-worktree");
  assert.equal(env.NODE_ENV, "test");
  assert.equal(env.PORT, "57819");
  assert.equal(env.ISSUE300_R2_LOCAL_API_ONLY, "1");
  assert.equal(env.MFA_PROTECTED_WRITER_ENABLED, "false");
  assert.equal(env.STAFF_PUSH_RETRIEVAL_CREATION_ENABLED, "false");
  assert.equal(env.STAFF_PUSH_WORKER_SENDING_ENABLED, "false");
  assert.equal(env.STAFF_PUSH_RETRIEVAL_INTENT_TTL_SECONDS, "300");
  assert.equal(env.STAFF_PUSH_RETRIEVAL_MAX_ATTEMPTS, "4");
  assert.equal(env.STAFF_PUSH_PROVIDER_CALL_TIMEOUT_SECONDS, "10");
  assert.equal(env.STAFF_PUSH_LEASE_DURATION_SECONDS, "30");
  assert.deepEqual(
    Object.fromEntries(Object.keys(oldStaffPushEnvironment)
      .map((name) => [name, env[name]])),
    oldStaffPushEnvironment,
    "all pinned Staff Push fields and disabled external behavior preserved",
  );
  assert.equal(env.DATABASE_URL, fixture.DATABASE_URL);
  assert.equal(env.STAFF_AUTH_WRITER_DATABASE_URL,
    fixture.STAFF_AUTH_WRITER_DATABASE_URL);
  assert.equal(env.MANAGEMENT_WRITER_DATABASE_URL,
    fixture.MANAGEMENT_WRITER_DATABASE_URL);
  assert.equal(env.ANTI_ABUSE_HMAC_SECRET_B64URL,
    fixture.ANTI_ABUSE_HMAC_SECRET_B64URL);
  assert.equal(env.ANTI_ABUSE_SQL_PROOF_SECRET_B64URL,
    fixture.ANTI_ABUSE_SQL_PROOF_SECRET_B64URL);
  for (const name of ["MIGRATION_DATABASE_URL",
    "RATING_FEEDBACK_APPROVER_DATABASE_URL",
    "RATING_FEEDBACK_EXECUTOR_DATABASE_URL", "DOCKER_HOST",
    "RATING_FEEDBACK_STAGE", "ISSUE463_W20_BOOTSTRAP"]) {
    assert.equal(Object.hasOwn(env, name), false,
      "old API must never inherit privileged " + name);
  }
});

test("W20 old API refuses mismatched host, role, credential or port", () => {
  for (const value of [
    { DATABASE_URL: at("postgres", "wrong") },
    { STAFF_AUTH_WRITER_DATABASE_URL:
      "postgresql://vaylet_staff_auth_writer:secret@198.51.100.20:57812/" +
      database },
    { STAFF_AUTH_WRITER_DATABASE_URL:
      at("vaylet_staff_auth_writer", "RuntimeSecret") },
    { DATABASE_URL: fixture.DATABASE_URL + "?sslmode=disable" },
  ]) {
    assert.throws(() => oldApiEnv({ ...fixture, ...value }, 57819,
      "C:/synthetic-old-worktree"));
  }
  assert.throws(() => oldApiEnv(fixture, 5432, "C:/synthetic-old-worktree"));
});
