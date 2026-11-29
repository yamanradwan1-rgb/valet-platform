// DB-01: run --before on an attested P7 PG17 with official 155 historical
// migrations, then --after on that SAME database after official 157 deploy.
// This is a separate controlled upgrade lane, not the fresh P7 browser lane.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";
import {
  assertLocalDocker, assertOwnedContainer,
} from "../../../apps/api/tools/issue463-browser-proof-docker.mjs";
import {
  assertStagedUpgrade, committedUpgradeManifest,
} from "../../../apps/api/tools/issue463-w20-populated-source.mjs";

const mode = process.argv[2];
if (!["--before", "--after"].includes(mode) || process.argv.length !== 3)
  throw Error("Issue463 populated upgrade proof requires --before or --after.");
const root = resolve(fileURLToPath(new URL("../../../", import.meta.url)));
const env = process.env;
const candidate = env.ISSUE463_P7_CANDIDATE;
const owner = env.ISSUE463_P7_OWNER;
const containerId = env.ISSUE463_P7_CONTAINER;
const database = "issue463_p7_" + owner?.slice(0, 12);
if (env.NODE_ENV !== "test" || env.CI !== undefined ||
    env.ISSUE463_BROWSER_QA !== "I_OWN_DISPOSABLE_463" ||
    !/^[a-f0-9]{32}$/.test(owner ?? "") ||
    !/^[a-f0-9]{64}$/.test(containerId ?? "") ||
    !/^[a-f0-9]{40}$/.test(candidate ?? "") ||
    env.RATING_FEEDBACK_ATTESTED_DATABASE !== database ||
    !/^\d{15,20}$/.test(env.RATING_FEEDBACK_ATTESTED_SYSTEM_IDENTIFIER ?? ""))
  throw Error("Issue463 populated upgrade requires owned P7 PG17 environment.");
const git = (args) => execFileSync("git", args, {
  cwd: root, encoding: "utf8", timeout: 10000, windowsHide: true,
}).trim();
if (git(["rev-parse", "HEAD"]) !== candidate ||
    git(["status", "--porcelain"]) !== "")
  throw Error("Issue463 populated upgrade requires exact clean committed source.");
assertLocalDocker();
const inspected = JSON.parse(execFileSync("docker", ["inspect", containerId], {
  encoding: "utf8", timeout: 10000, windowsHide: true,
}));
if (inspected.length !== 1) throw Error("Issue463 ambiguous PG17 target.");
const port = assertOwnedContainer(inspected[0], containerId, owner);
const url = new URL(env.MIGRATION_DATABASE_URL);
if (url.protocol !== "postgresql:" || url.hostname !== "127.0.0.1" ||
    url.port !== String(port) || url.pathname !== "/" + database ||
    url.username !== "issue463_p7_migrator" || !url.password ||
    url.search || url.hash)
  throw Error("Issue463 populated upgrade refuses external migrator URL.");
const runtimeUrl = new URL(env.DATABASE_URL);
if (runtimeUrl.protocol !== "postgresql:" ||
    runtimeUrl.hostname !== url.hostname || runtimeUrl.port !== url.port ||
    runtimeUrl.pathname !== url.pathname ||
    runtimeUrl.username !== "issue463_p7_runtime" ||
    !runtimeUrl.password || runtimeUrl.password === url.password ||
    runtimeUrl.search || runtimeUrl.hash) {
  throw Error("Issue463 populated upgrade requires separate actual R credentials.");
}

const manifest = committedUpgradeManifest(root);
const expected = mode === "--before" ? manifest.history : manifest.migrations;
assert.equal(expected.length, mode === "--before" ? 155 : 157,
  "exact historical or feature migration inventory");
assertStagedUpgrade(env.ISSUE463_W20_STAGE_ROOT, manifest, mode === "--after");
const id = (n) => "00000000-0000-4000-8000-" + String(n).padStart(12, "0");
const org = id(91001), loc = id(91002), user = id(91003);
const member = id(91004), vehicle = id(91005), visit = id(91006);
const token = "T".repeat(43);
const stamp = "2026-10-10T12:34:56.789Z";
let assertions = 0;
let step = "TARGET_ATTESTATION";
let assertionLabel = null;
function eq(actual, wanted, label) {
  assertionLabel = label;
  assert.deepEqual(actual, wanted, label);
  assertions++;
}
const client = new pg.Client({ connectionString: env.MIGRATION_DATABASE_URL });
const runtime = new pg.Client({ connectionString: env.DATABASE_URL });

async function expectDenied(sql, params, code, label) {
  let rejected;
  try {
    await runtime.query(sql, params);
  } catch (error) {
    rejected = error.code;
  }
  eq(rejected, code, label);
}

async function assertRuntime() {
  step = "R_LOGIN_AND_ROLE_ATTRIBUTES";
  await runtime.connect();
  await runtime.query("SET statement_timeout='10s'");
  const identity = (await runtime.query(
    "SELECT current_user usr,session_user login,current_database() db")).rows[0];
  eq([identity.usr,identity.login,identity.db],
    ["issue463_p7_runtime","issue463_p7_runtime",database],
    "actual independent R login");
  const flags = (await runtime.query(
    "SELECT rolcanlogin,rolinherit,rolsuper,rolcreatedb,rolcreaterole," +
    "rolreplication,rolbypassrls " +
    "FROM pg_roles WHERE rolname=current_user")).rows[0];
  eq(Object.values(flags), [true,false,false,false,false,false,false],
    "R stays LOGIN NOINHERIT without DDL, replication or bypass authority");
  const memberships = (await runtime.query(
    "SELECT count(*)::integer AS total FROM pg_auth_members " +
    "WHERE member=(SELECT oid FROM pg_roles WHERE rolname=current_user)")).rows[0];
  eq(memberships.total, 0,
    "R cannot inherit or SET another cluster role");

  const rawTables = mode === "--before" ?
    ["public.guest_ratings"] :
    ["public.guest_ratings","public.guest_rating_comments"];
  step = "R_RAW_TABLE_AND_COLUMN_ACL";
  for (const table of rawTables) {
    const raw = (await runtime.query(
      "SELECT has_table_privilege($1,'SELECT') AS s," +
      "has_table_privilege($1,'INSERT') AS i," +
      "has_table_privilege($1,'UPDATE') AS u," +
      "has_table_privilege($1,'DELETE') AS d," +
      "has_table_privilege($1,'TRUNCATE') AS t," +
      "has_table_privilege($1,'REFERENCES') AS r," +
      "has_table_privilege($1,'TRIGGER') AS g," +
      "has_table_privilege($1,'MAINTAIN') AS m", [table])).rows[0];
    eq(Object.values(raw), Array(8).fill(false),
      "R has no raw table DML privilege on " + table);
    const columns = (await runtime.query(
      "SELECT has_any_column_privilege($1,'SELECT') AS s," +
      "has_any_column_privilege($1,'INSERT') AS i," +
      "has_any_column_privilege($1,'UPDATE') AS u," +
      "has_any_column_privilege($1,'REFERENCES') AS r",
      [table])).rows[0];
    eq(Object.values(columns), [false,false,false,false],
      "R has no raw per-column privileges on " + table);
    await expectDenied("SELECT * FROM " + table + " LIMIT 1", [],
      "42501", "R real raw SELECT denied on " + table);
  }
  const grant = (await runtime.query(
    "SELECT has_function_privilege(" +
    "'public.guest_rating_submit(text,integer)','EXECUTE') AS permitted"
  )).rows[0].permitted;
  step = "R_LEGACY_AND_DORMANT_FUNCTION_ACL";
  eq(grant, true, "official provisioning retained only approved old ABI");
  const newWriter = (await runtime.query(
    "SELECT to_regprocedure('public.guest_rating_submit(text,integer,text,uuid)') " +
    "AS found")).rows[0].found;
  if (mode === "--before") {
    eq(newWriter, null, "historical 155 has no new 4-arg writer");
  } else {
    const denied = (await runtime.query(
      "SELECT has_function_privilege(" +
      "'public.guest_rating_submit(text,integer,text,uuid)','EXECUTE') " +
      "AS permitted")).rows[0].permitted;
    eq([Boolean(newWriter),denied], [true,false],
      "157 new writer exists but is dormant for R");
  }
  step = "R_LEGACY_2ARG_REPLAY";
  const replay = (await runtime.query(
    "SELECT result_code, rated_at FROM public.guest_rating_submit(" +
    "$1::text,$2::integer)", [token,4])).rows[0];
  eq([replay.result_code,replay.rated_at.toISOString()], ["OK",stamp],
    "actual R authorized 2-arg exact idempotent replay");
  step = "R_NEW_4ARG_DENIAL";
  await expectDenied(
    "SELECT result_code FROM public.guest_rating_submit(" +
    "$1::text,$2::integer,$3::text,$4::uuid)",
    [token,4,"dormant attempt",visit],
    mode === "--before" ? "42883" : "42501",
    "new client 4-arg unavailable via actual R");
}
try {
  await client.connect();
  await client.query("SET statement_timeout='10s'");
  const identity = (await client.query(
    "SELECT current_database() db,current_user usr,session_user login," +
    "current_setting('server_version_num')::int pg," +
    "system_identifier::text sid FROM pg_control_system()")).rows[0];
  eq([identity.db, identity.usr, identity.login, identity.sid],
    [database, "issue463_p7_migrator", "issue463_p7_migrator",
      env.RATING_FEEDBACK_ATTESTED_SYSTEM_IDENTIFIER], "owned database identity");
  eq(identity.pg >= 170000 && identity.pg < 180000, true, "PG17 version");
  step = "EXACT_PRISMA_MIGRATION_LEDGER";
  const ledger = (await client.query(
    "SELECT migration_name,checksum,finished_at,rolled_back_at " +
    "FROM public._prisma_migrations ORDER BY migration_name")).rows;
  eq(ledger.length, expected.length, "exact finished migration count");
  for (let index = 0; index < expected.length; index++) {
    const name = expected[index];
    const digest = manifest.digests.get(name);
    const receipt = ledger[index];
    if (receipt.migration_name !== name || receipt.checksum !== digest ||
        receipt.finished_at === null || receipt.rolled_back_at !== null)
      throw Error("Issue463 incomplete or mismatched official migration ledger.");
  }
  assertions++;
  if (mode === "--before") {
    step = "HISTORICAL_FIXTURE_AND_SEED";
    eq((await client.query(
      "SELECT to_regclass('public.guest_rating_comments') AS child")).rows[0].child,
    null, "before migration has no child table");
    await client.query("BEGIN");
    try {
      await client.query(
        "INSERT INTO organizations(id,name,status,timezone,updated_at) " +
        "VALUES($1,'Issue463 historical upgrade','ACTIVE','UTC',clock_timestamp())", [org]);
      await client.query(
        "INSERT INTO locations(id,organization_id,name,code,address_text,timezone,currency,status,updated_at) " +
        "VALUES($1,$2,'Issue463 historical location','H463','Synthetic','UTC','JOD','ACTIVE',clock_timestamp())",
        [loc, org]);
      await client.query(
        "INSERT INTO users(id,email,password_hash,status,updated_at) " +
        "VALUES($1,'historical-463@example.invalid','synthetic-only','ACTIVE',clock_timestamp())",
        [user]);
      await client.query(
        "INSERT INTO organization_memberships(id,organization_id,user_id,role,status,updated_at) " +
        "VALUES($1,$2,$3,'ORG_ADMIN','ACTIVE',clock_timestamp())", [member,org,user]);
      await client.query(
        "INSERT INTO vehicles(id,organization_id,temporary_descriptor,updated_at) " +
        "VALUES($1,$2,'Synthetic legacy vehicle',clock_timestamp())", [vehicle,org]);
      await client.query(
        "INSERT INTO valet_sessions(id,organization_id,location_id,vehicle_id,state," +
        "checked_in_by_membership_id,customer_access_token_hash,customer_access_expires_at," +
        "customer_access_generation,completed_at,created_at,updated_at) " +
        "VALUES($1,$2,$3,$4,'COMPLETED',$5,public.guest_browser_hash_secret($6)," +
        "clock_timestamp()+interval '1 hour',1,clock_timestamp()-interval '1 minute'," +
        "clock_timestamp()-interval '2 minutes',clock_timestamp())",
        [visit,org,loc,vehicle,member,token]);
      await client.query(
        "INSERT INTO guest_ratings(organization_id,location_id,valet_session_id,rating,rated_at) " +
        "VALUES($1,$2,$3,4,$4::timestamptz)", [org,loc,visit,stamp]);
      await client.query("COMMIT");
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    }
  } else {
    step = "FEATURE_CHILD_AND_IMMUTABLE_HISTORY";
    eq((await client.query(
      "SELECT to_regclass('public.guest_rating_comments') IS NOT NULL AS installed"
    )).rows[0].installed, true, "feature child table installed");
    eq((await client.query(
      "SELECT count(*)::int AS n FROM public.guest_rating_comments " +
      "WHERE valet_session_id=$1", [visit])).rows[0].n,
    0, "historical numeric rating has no fabricated child");
  }
  step = "HISTORICAL_RATING_PRESERVATION";
  const historical = (await client.query(
    "SELECT organization_id,location_id,valet_session_id,rating,rated_at " +
    "FROM public.guest_ratings WHERE valet_session_id=$1", [visit])).rows[0];
  eq([historical?.organization_id,historical?.location_id,
    historical?.valet_session_id,historical?.rating,historical?.rated_at?.toISOString()],
  [org,loc,visit,4,stamp], "existing rating and rated_at retained byte-exact");
  await assertRuntime();
  console.log(JSON.stringify({ result:"PASS", assertions,
    state:mode === "--before" ? "155_POPULATED" : "157_UPGRADED",
    expectedMigrations:expected.length, runtime:"issue463_p7_runtime" }));
} catch (error) {
  console.error(JSON.stringify({ result:"FAIL", assertions,
    step, assertion: error?.name === "AssertionError" ? assertionLabel : null,
    code:error.code ?? null, message:"Issue463 populated upgrade proof failed" }));
  process.exitCode = 1;
} finally {
  await runtime.end().catch(() => {});
  await client.end().catch(() => {});
}
