// Issue #463 P7 MA-07/LK-02/LK-03/LK-08: additional real PG17 authority
// interleavings. Only run inside the exact clean, owned P5_TEST target.
import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import pg from "pg";
import { assertP7SqlTarget } from "../../../apps/api/tools/issue463-browser-proof-sql-target.mjs";
import { seedFeedbackReaderFixture } from "./issue463-p5-disposable-fixture.mjs";
import { proveCohortBoundaries } from "./issue463-p5-extra-cohort.mjs";

const target = await assertP7SqlTarget();
const clients = [];
const receipt = [];
// 6 identity + 18 cohort + 33 reader-first + 13 writer-first + 24 expiry.
const expectedAssertions = 94;
let currentCase = "identity";
function eq(actual, expected, label) {
  assert.deepEqual(actual, expected, label);
  receipt.push(label);
}
async function connect(key, role) {
  const c = new pg.Client({
    connectionString: process.env[key], connectionTimeoutMillis: 5000,
  });
  await c.connect();
  clients.push(c);
  await c.query("SET statement_timeout='8s'");
  const identity = await one(c, "SELECT current_database() db, session_user role");
  eq([identity.db, identity.role], [target.database, role], key + " identity");
  return c;
}
const one = async (c, sql, args = []) => (await c.query(sql, args)).rows[0];
const readSql = `SELECT public.management_rating_feedback_projection(
  $1::uuid,$2::uuid,$3::text,$4::timestamptz,$5::uuid,
  $6::uuid,$7::uuid,$8::date,$9::date) AS result`;
const read = async (c, args) => (await one(c, readSql, args)).result;
const pid = async c => (await one(c, "SELECT pg_backend_pid() pid")).pid;
const rollback = c => c.query("ROLLBACK").catch(() => undefined);
async function outcome(pending) {
  try {
    await pending;
    return "SUCCESS";
  } catch (e) {
    return e.code ?? "ERROR";
  }
}
async function denied(c, args, label) {
  eq(await outcome(read(c, args)), "42501", label);
}
async function blocked(observer, waiting, holding, label) {
  let blockers = [];
  for (let n = 0; n < 40; n++) {
    blockers = (await one(observer, "SELECT pg_blocking_pids($1) ids", [waiting])).ids;
    if (blockers.includes(holding)) break;
    await delay(20);
  }
  eq(blockers.includes(holding), true, label);
}
function cases(f) {
  const { ids, lm, ca } = f;
  const token = "vsa1." + randomBytes(32).toString("base64url");
  const verifier = "staff-access-sha256:v1:" + createHash("sha256").update(token).digest("hex");
  const rotated = [...lm];
  rotated[2] = token;
  return [
    { label: "organization", actor: lm, sql: "UPDATE public.organizations SET status='INACTIVE' WHERE id=$1", args: [ids.org] },
    { label: "subscription", actor: lm, sql: "UPDATE public.organization_subscriptions SET dashboard_access_enabled=false WHERE organization_id=$1", args: [ids.org] },
    { label: "location", actor: lm, sql: "UPDATE public.locations SET status='INACTIVE' WHERE id=$1", args: [ids.active] },
    { label: "grant", actor: lm, sql: "DELETE FROM public.membership_location_access WHERE membership_id=$1 AND location_id=$2", args: [ids.lmMember, ids.active] },
    { label: "factor", actor: ca, sql: "UPDATE public.user_mfa_totp_factors SET state='RETIRED',retired_at=clock_timestamp() WHERE id=$1", args: [ids.factor] },
    { label: "user", actor: lm, sql: "UPDATE public.users SET status='DISABLED' WHERE id=$1", args: [ids.lmUser] },
    { label: "session revoke", actor: lm, sql: "UPDATE public.staff_auth_sessions SET revoked_at=clock_timestamp() WHERE id=$1", args: [ids.lmSession] },
    { label: "session rotate", actor: lm, sql: "UPDATE public.staff_auth_sessions SET current_access_token_hash=$2,last_rotated_at=clock_timestamp() WHERE id=$1", args: [ids.lmSession, verifier], rotated },
  ];
}
function visible(projection) {
  return projection.recentRatings.some(row => row.comment === "P5_VISIBLE_A");
}
async function authorityRace({ reader, writer, observer, scenario, order }) {
  const { label, actor, sql, args, rotated } = scenario;
  const prefix = label + " " + order;
  const readerPid = await pid(reader);
  const writerPid = await pid(writer);
  let pending;
  await reader.query("BEGIN");
  await writer.query("BEGIN");
  try {
    if (order === "reader-first") {
      eq(visible(await read(reader, actor)), true, prefix + " authorized before change");
      pending = writer.query(sql, args);
      void pending.catch(() => undefined);
      await blocked(observer, writerPid, readerPid, prefix + " writer blocked");
      await reader.query("COMMIT");
      eq((await pending).rowCount, 1, prefix + " one authority row changed");
      await writer.query("COMMIT");
    } else {
      eq((await writer.query(sql, args)).rowCount, 1, prefix + " one authority row changed");
      pending = outcome(read(reader, actor));
      await blocked(observer, readerPid, writerPid, prefix + " reader blocked");
      await writer.query("COMMIT");
      eq(await pending, "42501", prefix + " no stale credential after wait");
      await reader.query("ROLLBACK");
    }
    await denied(reader, actor, prefix + " fresh old authority denied");
    if (rotated) {
      eq(visible(await read(reader, rotated)), true, prefix + " new bearer authorized");
    }
  } finally {
    // Release the holder before awaiting the waiter even on an assertion failure.
    if (order === "reader-first") {
      await rollback(reader);
      await pending?.catch(() => undefined);
      await rollback(writer);
    } else {
      await rollback(writer);
      await pending?.catch(() => undefined);
      await rollback(reader);
    }
  }
}
const expiries = [
  {
    label: "CA MFA idle",
    // The assurance CHECK requires activity at or after authentication.
    // Keep authentication within eight hours while only the idle deadline expires.
    sql: "mfa_authenticated_at=statement_timestamp()-interval '1 hour',last_admin_activity_at=statement_timestamp()-interval '30 minutes'+interval '1300 milliseconds'",
    deadline: "last_admin_activity_at+interval '30 minutes'",
    actor: "ca",
  },
  {
    label: "CA MFA age",
    sql: "mfa_authenticated_at=clock_timestamp()-interval '8 hours'+interval '1300 milliseconds'",
    deadline: "mfa_authenticated_at+interval '8 hours'",
    actor: "ca",
  },
  {
    label: "LM access expiry",
    sql: "access_expires_at=clock_timestamp()+interval '1300 milliseconds'",
    deadline: "access_expires_at",
    actor: "lm",
  },
  {
    // The DB requires access_expires_at <= absolute_expires_at. An isolated
    // absolute-only expiry is impossible; exercise their common boundary.
    label: "LM joint access and absolute expiry",
    sql: "access_expires_at=statement_timestamp()+interval '1300 milliseconds',absolute_expires_at=statement_timestamp()+interval '1300 milliseconds'",
    deadline: "absolute_expires_at",
    actor: "lm",
  },
];
async function expiryRace({ migration, reader, writer, observer, fixture, spec }) {
  const actor = fixture[spec.actor];
  const readerPid = await pid(reader);
  const writerPid = await pid(writer);
  const { label, sql, deadline } = spec;
  eq(visible(await read(reader, actor)), true, label + " initially valid");
  await writer.query("BEGIN");
  let pending;
  try {
    // The actual reader first resolves its session then waits on the org fence.
    await writer.query(`SELECT pg_advisory_xact_lock(
      hashtextextended('staff-management-org:'||$1::text,0))`, [fixture.ids.org]);
    const row = await one(migration, `UPDATE public.staff_auth_sessions
      SET ${sql} WHERE id=$1 RETURNING (${deadline})::text AS deadline`, [actor[0]]);
    pending = outcome(read(reader, actor));
    await blocked(observer, readerPid, writerPid, label + " observed org fence wait");
    eq((await one(observer, "SELECT clock_timestamp()<$1::timestamptz valid", [row.deadline])).valid,
      true, label + " not expired when wait observed");
    // Use PostgreSQL's clock, not the host clock. The fence must be released
    // before the reader's 2-second lock timeout; 42501 is required, not 55P03.
    await observer.query(`SELECT pg_sleep(GREATEST(0,
      extract(epoch FROM $1::timestamptz-clock_timestamp()))+0.025)`, [row.deadline]);
    eq((await one(observer, "SELECT clock_timestamp()>=$1::timestamptz expired", [row.deadline])).expired,
      true, label + " expired while fenced");
    await writer.query("COMMIT");
    eq(await pending, "42501", label + " denies after wait");
    await denied(reader, actor, label + " fresh read denied");
  } finally {
    await rollback(writer);
    await pending?.catch(() => undefined);
    await rollback(reader);
  }
}

try {
  const migration = await connect("MIGRATION_DATABASE_URL", "issue463_p7_migrator");
  const writer = await connect("MIGRATION_DATABASE_URL", "issue463_p7_migrator");
  const observer = await connect("MIGRATION_DATABASE_URL", "issue463_p7_migrator");
  const reader = await connect("DATABASE_URL", "issue463_p7_runtime");
  const identity = await one(migration, `SELECT system_identifier::text sid,
    current_setting('server_version_num')::integer version FROM pg_control_system()`);
  eq([identity.sid, Math.floor(identity.version / 10000)], [target.system, 17], "attested PG17 system");
  eq((await one(reader, "SELECT public.rating_feedback_is_protected() ready")).ready,
    true, "protected P5_TEST");
  const fixture = await seedFeedbackReaderFixture(migration);
  currentCase = "DST and late cohort";
  await proveCohortBoundaries({ migration, reader, fixture, one, eq });
  for (const order of ["reader-first", "writer-first"]) {
    // The previous MA/LK proof covers six authority-row writer-first cases.
    const indexes = order === "reader-first" ? [0, 1, 2, 3, 4, 5, 6, 7] : [5, 6, 7];
    for (const index of indexes) {
      const fresh = await seedFeedbackReaderFixture(migration);
      const scenario = cases(fresh)[index];
      currentCase = scenario.label + " " + order;
      await authorityRace({ reader, writer, observer, scenario, order });
    }
  }
  for (const spec of expiries) {
    currentCase = spec.label;
    const fresh = await seedFeedbackReaderFixture(migration);
    await expiryRace({ migration, reader, writer, observer, fixture: fresh, spec });
  }
  currentCase = "exact receipt count";
  assert.equal(receipt.length, expectedAssertions);
  console.log(JSON.stringify({
    result: "PASS", assertions: receipt.length, expectedAssertions, cases: receipt,
    scope: "Issue463 additional MA-07/08 LK-02/03/08", candidate: process.env.ISSUE463_P7_CANDIDATE,
  }));
} catch (error) {
  // Labels are controlled constants; never print assertion payloads or SQL credentials.
  console.error(JSON.stringify({
    result: "FAIL", assertions: receipt.length, expectedAssertions, cases: receipt,
    failedCase: currentCase, code: error?.code ?? "ASSERT",
  }));
  process.exitCode = 1;
} finally {
  for (const c of clients) {
    await rollback(c);
    await c.end().catch(() => undefined);
  }
}
