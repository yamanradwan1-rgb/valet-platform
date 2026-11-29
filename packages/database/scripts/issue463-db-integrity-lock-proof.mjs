// DB-08/13/14: post-migration negatives on the exact disposable P7 PG17 target.
// Run after issue463-p2-disposable-smoke.mjs has seeded its synthetic rows.
import assert from "node:assert/strict";
import pg from "pg";
import { assertP7SqlTarget } from "../../../apps/api/tools/issue463-browser-proof-sql-target.mjs";

const target = await assertP7SqlTarget();
const id = (n) => "00000000-0000-4000-8000-" + String(n).padStart(12, "0");
const visitA = id(701);
const visitB = id(702);
const clients = [];
let assertions = 0;

function eq(actual, expected, reason) {
  assert.deepEqual(actual, expected, reason);
  assertions++;
}

async function connect(key) {
  const client = new pg.Client({ connectionString: process.env[key] });
  await client.connect();
  clients.push(client);
  await client.query("SET statement_timeout='5s'");
  return client;
}

async function one(client, sql, params = []) {
  return (await client.query(sql, params)).rows[0];
}

async function rejected(client, sql, params, code) {
  let observed;
  try {
    await client.query(sql, params);
  } catch (error) {
    observed = error.code;
  }
  eq(observed, code, "required SQLSTATE for rejected operation");
}

let migration;
let blocker;
try {
  migration = await connect("MIGRATION_DATABASE_URL");
  blocker = await connect("MIGRATION_DATABASE_URL");
  const runtime = await connect("DATABASE_URL");
  const approver = await connect("RATING_FEEDBACK_APPROVER_DATABASE_URL");
  const executor = await connect("RATING_FEEDBACK_EXECUTOR_DATABASE_URL");

  const identity = await one(migration,
    "SELECT current_database() db,current_user usr,system_identifier::text sid FROM pg_control_system()");
  eq(identity, { db: target.database, usr: "issue463_p7_migrator", sid: target.system },
    "attested migrator identity");
  const before = (await migration.query(
    "SELECT valet_session_id,rating,rated_at FROM public.guest_ratings " +
      "WHERE valet_session_id=ANY($1::uuid[]) ORDER BY valet_session_id",
    [[visitA, visitB]])).rows;
  eq(before.length, 2, "P2 fixture has immutable original ratings");
  const child = await one(migration,
    "SELECT state,comment_text FROM public.guest_rating_comments WHERE valet_session_id=$1",
    [visitB]);
  eq(child, { state: "ERASED", comment_text: null }, "terminal child fixture");

  await rejected(migration,
    "UPDATE public.guest_ratings SET rating=rating WHERE valet_session_id=$1",
    [visitA], "55000");
  await rejected(migration,
    "DELETE FROM public.guest_ratings WHERE valet_session_id=$1", [visitA], "55000");
  await rejected(migration,
    "UPDATE public.guest_rating_comments SET state='PRESENT' WHERE valet_session_id=$1",
    [visitB], "55000");
  await rejected(migration,
    "DELETE FROM public.guest_rating_comments WHERE valet_session_id=$1", [visitB], "55000");
  for (const client of [runtime, approver, executor]) {
    await rejected(client, "SELECT comment_text FROM public.guest_rating_comments", [], "42501");
    await rejected(client,
      "UPDATE public.guest_rating_comments SET comment_text=NULL WHERE valet_session_id=$1",
      [visitB], "42501");
    await rejected(client,
      "DELETE FROM public.guest_rating_comments WHERE valet_session_id=$1", [visitB], "42501");
    await rejected(client, "TRUNCATE public.guest_rating_comments", [], "42501");
  }

  const canonical = "  مرحبا\r\nHello 👨‍👩‍👧  ";
  const expected = (await one(migration,
    "SELECT rating_feedback_private.canonical_comment($1::text) AS text",
    [canonical])).text;
  const c = (await one(migration,
    'SELECT rating_feedback_private.canonical_comment(($1::text COLLATE "C")) AS text',
    [canonical])).text;
  eq(Buffer.from(c, "utf8"), Buffer.from(expected, "utf8"),
    "canonical UTF8 bytes under C collation");
  const icu = await one(migration,
    "SELECT count(*)::int AS n FROM pg_catalog.pg_collation " +
    "WHERE collname='und-x-icu' AND collprovider='i'");
  if (icu.n === 1) {
    const collated = (await one(migration,
      'SELECT rating_feedback_private.canonical_comment(($1::text COLLATE "und-x-icu")) AS text',
      [canonical])).text;
    eq(Buffer.from(collated, "utf8"), Buffer.from(expected, "utf8"),
      "canonical UTF8 bytes under ICU collation");
  }

  // Real conflicting DDL request while another backend holds a read lock.
  await migration.query("BEGIN");
  try {
    await migration.query("LOCK TABLE public.guest_ratings IN ACCESS SHARE MODE");
    await blocker.query("BEGIN");
    try {
      await blocker.query("SET LOCAL lock_timeout='250ms'");
      await rejected(blocker,
        "ALTER TABLE public.guest_ratings ADD COLUMN issue463_w20_lock_probe integer",
        [], "55P03");
    } finally {
      await blocker.query("ROLLBACK");
    }
  } finally {
    await migration.query("ROLLBACK");
  }

  await blocker.query("BEGIN");
  try {
    await blocker.query(
      "ALTER TABLE public.guest_ratings ADD COLUMN issue463_w20_lock_probe integer");
    await rejected(blocker, "SELECT 1/0", [], "22012");
  } finally {
    await blocker.query("ROLLBACK");
  }
  eq((await one(migration, "SELECT to_regclass('public.guest_ratings') IS NOT NULL AS ok")).ok,
    true, "rating table still present");
  eq((await one(migration,
    "SELECT count(*)::int AS n FROM information_schema.columns " +
    "WHERE table_schema='public' AND table_name='guest_ratings' " +
    "AND column_name='issue463_w20_lock_probe'")).n, 0,
  "timed-out and failed DDL left no column");
  eq((await migration.query(
    "SELECT valet_session_id,rating,rated_at FROM public.guest_ratings " +
      "WHERE valet_session_id=ANY($1::uuid[]) ORDER BY valet_session_id",
    [[visitA, visitB]])).rows, before, "original ratings/timestamps unchanged");

  console.log(JSON.stringify({ result: "PASS", assertions,
    scope: "DB-08 immutable rows, direct privileges; DB-13 expression collation; DB-14 DDL lock/rollback",
    actualDatabaseCollationProven: false, migrationUpgradeProven: false }));
} catch (error) {
  console.error(JSON.stringify({ result: "FAIL", assertions,
    code: error.code ?? null, message: "Issue463 DB integrity proof failed" }));
  process.exitCode = 1;
} finally {
  for (const client of clients) await client.end().catch(() => {});
}
