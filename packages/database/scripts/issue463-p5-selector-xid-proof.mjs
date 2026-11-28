// Issue463 MA01/02/03/05/07 LK01/03: targeted runtime selector and preheld-lock proof.
// Independent of the 94 W22 assertions; owned exact P5_TEST PG17 only.
import assert from "node:assert/strict";
import console from "node:console";
import process from "node:process";
import { randomUUID } from "node:crypto";
import pg from "pg";
import { assertP7SqlTarget } from "../../../apps/api/tools/issue463-browser-proof-sql-target.mjs";
import { seedFeedbackReaderFixture } from "./issue463-p5-disposable-fixture.mjs";

const receipt = [];
const clients = [];
// Identity 4 + scope 5 + selectors 16 + role 5 + preheld-XID 12.
const expectedAssertions = 42;
let phase = "target";
let target;
function eq(actual, expected, label) {
  phase = label;
  assert.deepEqual(actual, expected, label);
  receipt.push(label);
}
const one = async (c, sql, args = []) => (await c.query(sql, args)).rows[0];
const readSql = `SELECT public.management_rating_feedback_projection(
  $1::uuid,$2::uuid,$3::text,$4::timestamptz,$5::uuid,
  $6::uuid,$7::uuid,$8::date,$9::date) AS result`;
const read = async (c, args) => (await one(c, readSql, args)).result;
async function connect(key, role) {
  phase = key + " connect";
  const c = new pg.Client({
    connectionString: process.env[key], connectionTimeoutMillis: 5000,
  });
  clients.push(c);
  await c.connect();
  await c.query("SET statement_timeout='8s'");
  const identity = await one(c, "SELECT current_database() db,session_user role");
  eq([identity.db, identity.role], [target.database, role], key + " identity");
  return c;
}
function change(args, ...pairs) {
  const copy = [...args];
  for (const [index, value] of pairs) copy[index] = value;
  return copy;
}
async function denied(c, args, label, expected = "42501") {
  phase = label;
  let code = "SUCCESS";
  try { await read(c, args); } catch (e) { code = e?.code ?? "ERROR"; }
  eq(code, expected, label);
}
const summary = r => [r.eligibleCompletedVisits, r.ratedVisits,
  r.averageRating, r.participationRate, r.recentRatings.length];
const xid = c => one(c, "SELECT pg_current_xact_id()::text xid");
const activity = async (m, id) => (await one(m,
  "SELECT last_admin_activity_at::text AS value FROM public.staff_auth_sessions WHERE id=$1",
  [id])).value;
async function preheld({ m, r, actor, label, exclusive }) {
  phase = label + " begin";
  const before = await activity(m, actor[0]);
  await r.query("BEGIN");
  try {
    const initial = await xid(r);
    // Match the API's preheld session lock mode: CA MFA EXCLUSIVE; LM SHARED.
    const locked = await one(r, `SELECT session_id::text id,user_id::text AS usr
      FROM public.staff_auth_lock_current_session(
        $1::uuid,$2::uuid,$3::text,$4::timestamptz,$5::text)`,
    [...actor.slice(0,4), exclusive ? "EXCLUSIVE" : "SHARED"]);
    eq(locked, { id: actor[0], usr: actor[1] }, label + " actual preheld session identity");
    // CA authorization preholds the exclusive org boundary; LM uses shared.
    const fn = exclusive ? "pg_advisory_xact_lock" : "pg_advisory_xact_lock_shared";
    await r.query(`SELECT pg_catalog.${fn}(
      hashtextextended('staff-management-org:'||$1::text,0))`, [actor[5]]);
    const advisoryModes = () => one(r, `SELECT
      count(*) FILTER (WHERE mode='ExclusiveLock')::int AS exclusive,
      count(*) FILTER (WHERE mode='ShareLock')::int AS shared
      FROM pg_catalog.pg_locks
      WHERE pid=pg_backend_pid() AND locktype='advisory' AND granted`);
    const beforeLocks = await advisoryModes();
    eq(beforeLocks, exclusive ? { exclusive: 2, shared: 0 } : { exclusive: 0, shared: 2 },
      label + " preheld advisory modes");
    const result = await read(r, actor);
    eq(result.recentRatings.some(row => row.comment === "P5_VISIBLE_A"), true,
      label + " actual nested reader returns authorized text");
    eq(await xid(r), initial, label + " same transaction");
    const afterLocks = await advisoryModes();
    // Acquiring SHARED while already owning EXCLUSIVE is legal in the same XID.
    // LM must never upgrade either advisory lock to EXCLUSIVE.
    eq(afterLocks.exclusive, beforeLocks.exclusive, label + " no exclusive upgrade");
    await r.query("COMMIT");
    eq(await activity(m, actor[0]), before, label + " direct projection does not touch activity");
  } finally { await r.query("ROLLBACK").catch(() => undefined); }
}

try {
  target = await assertP7SqlTarget();
  const m = await connect("MIGRATION_DATABASE_URL", "issue463_p7_migrator");
  const r = await connect("DATABASE_URL", "issue463_p7_runtime");
  const identity = await one(m, `SELECT system_identifier::text sid,
    current_setting('server_version_num')::integer version FROM pg_control_system()`);
  eq([identity.sid, Math.floor(identity.version / 10000)], [target.system,17], "attested PG17 system");
  eq((await one(r, "SELECT public.rating_feedback_is_protected() ready")).ready, true, "protected P5_TEST");
  phase = "seed distinct authority fixtures";
  const a = await seedFeedbackReaderFixture(m);
  const b = await seedFeedbackReaderFixture(m);
  const ungranted = randomUUID();
  await m.query(`INSERT INTO public.locations
    (id,organization_id,name,code,address_text,timezone,currency,status,updated_at)
    VALUES($1,$2,$3,$4,'Test Only','UTC','JOD','ACTIVE',clock_timestamp())`,
  [ungranted,a.ids.org,"P5 ungranted "+ungranted.slice(0,8),ungranted.slice(0,8)]);

  // 5 scope assertions, including positive CA location and actual foreign tenant.
  eq(summary(await read(r, change(a.ca,[6,a.ids.active]))),
    [5,4,"3.2500","0.800000",4], "CA authorized active location");
  await denied(r,change(a.lm,[6,ungranted]),"LM active ungranted location");
  await denied(r,change(a.ca,[6,a.ids.historical]),"CA inactive target location");
  await denied(r,change(a.lm,[6,a.ids.historical]),"LM inactive target location");
  eq(summary(await read(r,b.ca)),[6,5,"3.0000","0.833333",4],"foreign CA own company positive");

  // 16 new selector-binding checks, with two genuinely authorized tenants.
  const forged = [
    ["foreign session id",change(a.ca,[0,b.ca[0]])],
    ["foreign user id",change(a.ca,[1,b.ca[1]])],
    ["valid other bearer only",change(a.ca,[2,b.ca[2]])],
    ["wrong creation time",change(a.ca,[3,"2026-11-01T00:00:01Z"])],
    ["same tenant other membership",change(a.ca,[4,a.lm[4]])],
    ["foreign membership",change(a.ca,[4,b.ca[4]])],
    ["foreign full credential local membership",change(a.ca,[0,b.ca[0]],[1,b.ca[1]],[2,b.ca[2]],[3,b.ca[3]])],
    ["foreign credential and membership local scope",change(b.ca,[5,a.ids.org])],
    ["local credential foreign membership and scope",change(a.ca,[4,b.ca[4]],[5,b.ids.org])],
    ["local LM credential foreign valid scope",change(b.lm,[0,a.lm[0]],[1,a.lm[1]],[2,a.lm[2]],[3,a.lm[3]])],
    ["missing session",change(a.ca,[0,null])],
    ["missing user",change(a.ca,[1,null])],
    ["missing bearer",change(a.ca,[2,null])],
    ["missing creation",change(a.ca,[3,null])],
    ["missing membership",change(a.ca,[4,null])],
    ["missing organization",change(a.ca,[5,null])],
  ];
  for (const [label,args] of forged) await denied(r,args,label);

  // 12 assertions: exact direct SQL composition, not a mounted CA activity touch.
  await preheld({m,r,actor:a.ca,label:"CA",exclusive:true});
  await preheld({m,r,actor:a.lm,label:"LM",exclusive:false});

  // 5 assertions: explicit role writer-first, then two forbidden role classes.
  phase = "role writer first";
  await m.query("BEGIN");
  try {
    eq((await m.query(`UPDATE public.organization_memberships
      SET role='VALET_SUPERVISOR' WHERE id=$1`,[a.ids.lmMember])).rowCount,1,
      "supervisor role writer changes one row");
    await denied(r,a.lm,"role writer first NOWAIT","55P03");
    await m.query("COMMIT");
  } finally { await m.query("ROLLBACK").catch(() => undefined); }
  await denied(r,a.lm,"committed supervisor denied");
  eq((await m.query(`UPDATE public.organization_memberships
    SET role='VALET_EMPLOYEE' WHERE id=$1`,[a.ids.lmMember])).rowCount,1,
    "employee role changes one row");
  await denied(r,a.lm,"committed employee denied");

  phase = "exact assertion count";
  assert.equal(receipt.length,expectedAssertions);
  console.log(JSON.stringify({result:"PASS",assertions:receipt.length,expectedAssertions,
    scope:"MA01/02/03/05/07 LK01/03",candidate:process.env.ISSUE463_P7_CANDIDATE,
    database:target.database,system:target.system,cases:receipt}));
} catch (error) {
  const code = error?.code;
  console.error(JSON.stringify({result:"FAIL",assertions:receipt.length,expectedAssertions,
    failedCase:phase,code:code==="ERR_ASSERTION"?"ASSERT":
      typeof code==="string"&&/^[0-9A-Z]{5}$/.test(code)?code:"ERROR"}));
  process.exitCode = 1;
} finally {
  for (const c of clients) {
    await c.query("ROLLBACK").catch(() => undefined);
    await c.end().catch(() => undefined);
  }
}
