// DB-01: run --before on an attested P7 PG17 with official 155 historical
// migrations, then --after on that SAME database after official 157 deploy.
// This is a separate controlled upgrade lane, not the fresh P7 browser lane.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { resolve, join } from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";
import {
  assertLocalDocker, assertOwnedContainer,
} from "../../../apps/api/tools/issue463-browser-proof-docker.mjs";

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

const migrationRoot = join(root, "packages/database/prisma/migrations");
const all = readdirSync(migrationRoot, { withFileTypes: true })
  .filter((entry) => entry.isDirectory() &&
    entry.name.match(/^\d{14}_/u))
  .map((entry) => entry.name).sort();
const excluded = new Set([
  "20261127000100_issue463_guest_rating_comments_p2",
  "20261127000200_issue463_management_feedback_reader_p5",
]);
const expected = mode === "--before" ? all.filter((x) => !excluded.has(x)) : all;
assert.equal(all.length, 157, "exact integrated feature migration inventory");
assert.equal(expected.length, mode === "--before" ? 155 : 157,
  "exact historical or feature migration inventory");
const id = (n) => "00000000-0000-4000-8000-" + String(n).padStart(12, "0");
const org = id(91001), loc = id(91002), user = id(91003);
const member = id(91004), vehicle = id(91005), visit = id(91006);
const token = "T".repeat(43);
const stamp = "2026-10-10T12:34:56.789Z";
let assertions = 0;
function eq(actual, wanted, label) {
  assert.deepEqual(actual, wanted, label);
  assertions++;
}
const client = new pg.Client({ connectionString: env.MIGRATION_DATABASE_URL });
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
  const ledger = (await client.query(
    "SELECT migration_name,checksum,finished_at,rolled_back_at " +
    "FROM public._prisma_migrations ORDER BY migration_name")).rows;
  eq(ledger.length, expected.length, "exact finished migration count");
  for (let index = 0; index < expected.length; index++) {
    const name = expected[index];
    const digest = createHash("sha256")
      .update(readFileSync(join(migrationRoot, name, "migration.sql"))).digest("hex");
    const receipt = ledger[index];
    if (receipt.migration_name !== name || receipt.checksum !== digest ||
        receipt.finished_at === null || receipt.rolled_back_at !== null)
      throw Error("Issue463 incomplete or mismatched official migration ledger.");
  }
  assertions++;
  if (mode === "--before") {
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
    eq((await client.query(
      "SELECT to_regclass('public.guest_rating_comments') IS NOT NULL AS installed"
    )).rows[0].installed, true, "feature child table installed");
    eq((await client.query(
      "SELECT count(*)::int AS n FROM public.guest_rating_comments " +
      "WHERE valet_session_id=$1", [visit])).rows[0].n,
    0, "historical numeric rating has no fabricated child");
  }
  const historical = (await client.query(
    "SELECT organization_id,location_id,valet_session_id,rating,rated_at " +
    "FROM public.guest_ratings WHERE valet_session_id=$1", [visit])).rows[0];
  eq([historical?.organization_id,historical?.location_id,
    historical?.valet_session_id,historical?.rating,historical?.rated_at?.toISOString()],
  [org,loc,visit,4,stamp], "existing rating and rated_at retained byte-exact");
  const legacy = (await client.query(
    "SELECT result_code, rated_at FROM public.guest_rating_submit($1::text,$2::integer)",
    [token,4])).rows[0];
  eq([legacy.result_code,legacy.rated_at.toISOString()], ["OK",stamp],
    "original 2-arg writer returns unchanged historical timestamp");
  console.log(JSON.stringify({ result:"PASS", assertions,
    state:mode === "--before" ? "155_POPULATED" : "157_UPGRADED",
    expectedMigrations:expected.length }));
} catch (error) {
  console.error(JSON.stringify({ result:"FAIL", assertions,
    code:error.code ?? null, message:"Issue463 populated upgrade proof failed" }));
  process.exitCode = 1;
} finally {
  await client.end().catch(() => {});
}
