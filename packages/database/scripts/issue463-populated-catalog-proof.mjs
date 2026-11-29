// W20 standalone read-only owner/ACL/readiness receipt. Does not alter 16/20.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { resolve } from "node:path";
import process from "node:process";
import { fileURLToPath, URL } from "node:url";
import console from "node:console";
import pg from "pg";
import { assertLocalDocker, assertOwnedContainer }
  from "../../../apps/api/tools/issue463-browser-proof-docker.mjs";
import {
  assertStagedUpgrade, committedUpgradeManifest,
  legacyS04ReadinessSignatures, legacyBrowserReadinessSignatures,
}
  from "../../../apps/api/tools/issue463-w20-populated-source.mjs";

const root = resolve(fileURLToPath(new URL("../../../", import.meta.url)));
const stage = process.argv[2], env = process.env;
if (process.argv.length !== 3 || !["155", "157"].includes(stage))
  throw Error("Issue463 W20 catalog stage must be 155 or 157.");
const owner = env.ISSUE463_P7_OWNER;
const database = "issue463_p7_" + owner?.slice(0, 12);
const container = env.ISSUE463_P7_CONTAINER;
if (env.NODE_ENV !== "test" || env.CI !== undefined ||
    env.ISSUE463_BROWSER_QA !== "I_OWN_DISPOSABLE_463" ||
    !/^[a-f0-9]{32}$/.test(owner ?? "") ||
    !/^[a-f0-9]{64}$/.test(container ?? "") ||
    !/^[a-f0-9]{40}$/.test(env.ISSUE463_P7_CANDIDATE ?? "") ||
    env.RATING_FEEDBACK_ATTESTED_DATABASE !== database ||
    !/^\d{15,20}$/.test(env.RATING_FEEDBACK_ATTESTED_SYSTEM_IDENTIFIER ?? ""))
  throw Error("Issue463 W20 catalog refuses non-disposable PG target.");
const git = (args) => execFileSync("git", args, { cwd: root,
  encoding: "utf8", timeout: 10000, windowsHide: true,
  stdio: ["ignore", "pipe", "pipe"] }).trim();
if (git(["rev-parse", "HEAD"]) !== env.ISSUE463_P7_CANDIDATE ||
    git(["status", "--porcelain"]) !== "")
  throw Error("Issue463 W20 catalog requires exact clean source.");
assertStagedUpgrade(env.ISSUE463_W20_STAGE_ROOT,
  committedUpgradeManifest(root), stage === "157");
assertLocalDocker();
const info = JSON.parse(execFileSync("docker", ["inspect", container], {
  encoding: "utf8", timeout: 10000, windowsHide: true,
  stdio: ["ignore", "pipe", "pipe"],
}));
assert.equal(info.length, 1, "unique container");
const port = assertOwnedContainer(info[0], container, owner);
function urlOf(key, role) {
  const parsed = new URL(env[key]);
  assert.deepEqual([parsed.protocol, parsed.hostname, parsed.port,
    parsed.pathname, parsed.username, parsed.search, parsed.hash],
    ["postgresql:", "127.0.0.1", String(port),
      "/" + database, role, "", ""], "isolated credentials " + key);
  assert.ok(parsed.password, "separate credential present");
  return env[key];
}
const migratorUrl = urlOf("MIGRATION_DATABASE_URL", "issue463_p7_migrator");
const runtimeUrl = urlOf("DATABASE_URL", "issue463_p7_runtime");
urlOf("MANAGEMENT_WRITER_DATABASE_URL", "vaylet_management_writer");
const mixed = env.ISSUE463_W20_MIXED === "1";
if (!["0","1"].includes(env.ISSUE463_W20_MIXED))
  throw Error("Issue463 W20 catalog missing fixed mixed mode.");
if (mixed) urlOf("STAFF_AUTH_WRITER_DATABASE_URL","vaylet_staff_auth_writer");

const s04 = legacyS04ReadinessSignatures;
const browser = legacyBrowserReadinessSignatures;
const bearer = "public.guest_rating_submit(text,integer)";
const locker = "public.staff_auth_lock_current_session(uuid,uuid,text,timestamptz,text)";
const newWriters = [
  "public.guest_rating_submit(text,integer,text,uuid)",
  "public.guest_browser_rating_submit(text,integer,text,uuid)",
];
const projection = "public.management_rating_feedback_projection(uuid,uuid,text,timestamptz,uuid,uuid,uuid,date,date)";
const phase = "public.rating_feedback_is_protected()";
const functions = [...s04, ...browser, bearer, locker,
  ...(stage === "157" ? [...newWriters,projection,phase] : [])];
const roles = ["issue463_p7_migrator", "issue463_p7_runtime",
  "vaylet_management_writer", "vaylet_staff_session_lock_owner",
  ...(mixed ? ["vaylet_staff_auth_writer"] : []),
  ...(stage === "157" ? [
    "vaylet_rating_feedback_reader_owner",
    "vaylet_rating_feedback_privacy_owner",
    "vaylet_rating_feedback_privacy_approver",
    "vaylet_rating_feedback_privacy_executor",
  ] : [])];
function eq(actual, wanted, label) { assert.deepEqual(actual, wanted, label); }
function canonical(value) {
  if (Array.isArray(value))
    return value.map(canonical).sort((a, b) =>
      JSON.stringify(a).localeCompare(JSON.stringify(b)));
  if (value && typeof value === "object")
    return Object.fromEntries(Object.entries(value).sort(([a],[b]) =>
      a.localeCompare(b)).map(([key,v]) => [key,canonical(v)]));
  return value;
}
async function fingerprint(m) {
  const snapshot = {};
  const add = async (key, sql, args = []) => {
    snapshot[key] = (await m.query(sql, args)).rows;
  };
  await add("roles",
    "SELECT rolname,rolcanlogin,rolinherit,rolsuper,rolcreatedb,rolcreaterole," +
    "rolreplication,rolbypassrls FROM pg_roles WHERE rolname=ANY($1::text[]) ORDER BY rolname",
    [roles]);
  await add("memberships", [
    "SELECT parent.rolname AS parent,member.rolname AS member,grantor.rolname AS grantor,",
    "edge.inherit_option,edge.set_option,edge.admin_option",
    "FROM pg_auth_members edge JOIN pg_roles parent ON parent.oid=edge.roleid",
    "JOIN pg_roles member ON member.oid=edge.member",
    "JOIN pg_roles grantor ON grantor.oid=edge.grantor",
    "WHERE parent.rolname=ANY($1::text[]) OR member.rolname=ANY($1::text[])",
    "ORDER BY parent.rolname,member.rolname,grantor.rolname",
  ].join(" "), [roles]);
  await add("schemas", [
    "SELECT n.nspname AS schema,owner.rolname AS owner,n.nspacl AS acl",
    "FROM pg_namespace n JOIN pg_roles owner ON owner.oid=n.nspowner",
    "WHERE n.nspname !~ '^pg_' AND n.nspname<>'information_schema'",
    "ORDER BY n.nspname",
  ].join(" "));
  await add("relations", [
    "SELECT n.nspname AS schema,c.relname AS name,c.relkind,owner.rolname AS owner,c.relacl AS acl",
    "FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace",
    "JOIN pg_roles owner ON owner.oid=c.relowner",
    "WHERE n.nspname !~ '^pg_' AND n.nspname<>'information_schema'",
    "ORDER BY n.nspname,c.relname",
  ].join(" "));
  await add("columns", [
    "SELECT n.nspname AS schema,c.relname AS relation,a.attname AS column,a.attacl AS acl",
    "FROM pg_attribute a JOIN pg_class c ON c.oid=a.attrelid",
    "JOIN pg_namespace n ON n.oid=c.relnamespace",
    "WHERE n.nspname !~ '^pg_' AND n.nspname<>'information_schema'",
    "AND a.attnum>0 AND NOT a.attisdropped AND a.attacl IS NOT NULL",
    "ORDER BY n.nspname,c.relname,a.attnum",
  ].join(" "));
  await add("functions", [
    "SELECT n.nspname AS schema,p.oid::regprocedure::text AS signature,",
    "owner.rolname AS owner,p.prosecdef,p.proconfig,p.proacl",
    "FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace",
    "JOIN pg_roles owner ON owner.oid=p.proowner",
    "WHERE n.nspname !~ '^pg_' AND n.nspname<>'information_schema'",
    "ORDER BY n.nspname,p.oid::regprocedure::text",
  ].join(" "));
  await add("defaults", [
    "SELECT owner.rolname AS owner,COALESCE(n.nspname,'') AS schema,",
    "d.defaclobjtype,d.defaclacl FROM pg_default_acl d",
    "JOIN pg_roles owner ON owner.oid=d.defaclrole",
    "LEFT JOIN pg_namespace n ON n.oid=d.defaclnamespace",
    "ORDER BY owner.rolname,COALESCE(n.nspname,''),d.defaclobjtype",
  ].join(" "));
  await add("database", [
    "SELECT owner.rolname AS owner,d.datacl FROM pg_database d",
    "JOIN pg_roles owner ON owner.oid=d.datdba WHERE d.datname=current_database()",
  ].join(" "));
  eq(snapshot.roles.length, roles.length, "expected role catalog inventory");
  return {
    sha256:createHash("sha256").update(JSON.stringify(canonical(snapshot))).digest("hex"),
    roles:snapshot.roles.length, relations:snapshot.relations.length,
    functions:snapshot.functions.length,
  };
}
async function verify(m, r) {
  const target = (await m.query(
    "SELECT current_database() AS db,current_user AS principal," +
    "system_identifier::text AS sid FROM pg_control_system()")).rows[0];
  eq([target.db,target.principal,target.sid],
    [database,"issue463_p7_migrator",env.RATING_FEEDBACK_ATTESTED_SYSTEM_IDENTIFIER],
    "attested M principal, database and PG17 system identity");
  eq((await r.query("SELECT current_user AS usr")).rows[0].usr,
    "issue463_p7_runtime", "independent R SQL login");
  const runtimeRole = (await r.query(
    "SELECT rolcanlogin,rolinherit,rolsuper,rolcreatedb,rolcreaterole," +
    "rolreplication,rolbypassrls FROM pg_roles WHERE rolname=current_user"
  )).rows[0];
  eq(Object.values(runtimeRole),[true,false,false,false,false,false,false],
    "R login is NOINHERIT without elevated authority");
  eq((await r.query(
    "SELECT count(*)::integer AS n FROM pg_auth_members " +
    "WHERE member=(SELECT oid FROM pg_roles WHERE rolname=current_user)"
  )).rows[0].n,0,"R cannot inherit or SET nested role");
  for (const name of roles.filter((name) =>
    name !== "issue463_p7_migrator" && name !== "issue463_p7_runtime")) {
    const role = (await m.query(
      "SELECT rolcanlogin,rolinherit,rolsuper,rolcreatedb,rolcreaterole," +
      "rolreplication,rolbypassrls FROM pg_roles WHERE rolname=$1",[name]
    )).rows[0];
    const noLogin = ["vaylet_staff_session_lock_owner",
      "vaylet_rating_feedback_reader_owner",
      "vaylet_rating_feedback_privacy_owner"].includes(name);
    eq(Object.values(role),[!noLogin,false,false,false,false,false,false],
      "expected isolated login/no-login owner: " + name);
  }
  eq((await m.query(
    "SELECT count(*)::integer AS n FROM s04_quota_guard.proof_key")).rows[0].n,
    1,"official S04 proof key is provisioned exactly once");
  await m.query("BEGIN READ ONLY");
  try {
    await m.query("SET LOCAL ROLE vap1_proof_owner");
    eq((await m.query("SELECT phase FROM auth_proof_private.option_c_launch_boundary " +
      "WHERE singleton")).rows[0]?.phase, "LEGACY", "no PROTECTED/RELEASE");
  } finally { await m.query("ROLLBACK"); }
  const metadata = (await m.query([
    "SELECT requested.name AS signature,owner.rolname AS owner,p.prosecdef,p.proconfig,",
    "NOT EXISTS(SELECT 1 FROM aclexplode(COALESCE(p.proacl,acldefault('f',p.proowner))) a",
    "WHERE a.grantee=0 AND a.privilege_type='EXECUTE') AS public_denied",
    "FROM unnest($1::text[]) AS requested(name)",
    "LEFT JOIN pg_proc p ON p.oid=to_regprocedure(requested.name)",
    "LEFT JOIN pg_roles owner ON owner.oid=p.proowner",
  ].join(" "),[functions])).rows;
  eq(metadata.length,functions.length,"exact relevant function count");
  for (const value of metadata) {
    const wanted = [projection,phase].includes(value.signature) ?
      "vaylet_rating_feedback_reader_owner" :
      value.signature===locker ? "vaylet_staff_session_lock_owner" :
      "issue463_p7_migrator";
    eq([value.owner,value.prosecdef,value.public_denied],
      [wanted,true,true],"exact SECURITY DEFINER owner and no PUBLIC EXECUTE " +
        value.signature);
    const expectedPath = [...browser,bearer].includes(value.signature) ?
      ["search_path=pg_catalog, public"] :
      value.signature === "public.cleanup_expired_anti_abuse_events()" ?
        ["search_path=pg_catalog, public","lock_timeout=200ms",
          "statement_timeout=500ms"] : ["search_path=pg_catalog"];
    eq(value.proconfig,expectedPath,
      "expected SQL SECURITY DEFINER search path and deadline policy");
  }
  for (const signature of [...s04,...browser,bearer,locker]) {
    const granted = (await r.query(
      "SELECT COALESCE(has_function_privilege(current_user," +
      "to_regprocedure($1),'EXECUTE'),false) AS ok",[signature])).rows[0].ok;
    eq(granted,true,"old API SQL EXECUTE readiness: "+signature);
  }
  eq((await r.query([
    "SELECT to_regclass('public.anti_abuse_events') IS NOT NULL",
    "AND has_table_privilege(current_user,'public.anti_abuse_events','SELECT')",
    "AND NOT has_any_column_privilege(current_user,'public.anti_abuse_events','INSERT')",
    "AND NOT has_any_column_privilege(current_user,'public.anti_abuse_events','UPDATE')",
    "AS ready",
  ].join(" "))).rows[0].ready,true,"legacy S04 table readiness");
  for (const table of ["public.guest_ratings",
    ...(stage==="157"?["public.guest_rating_comments"]:[])]) {
    eq((await m.query(
      "SELECT owner.rolname AS name FROM pg_class c JOIN pg_roles owner " +
      "ON owner.oid=c.relowner WHERE c.oid=$1::regclass",[table])).rows[0]?.name,
    "issue463_p7_migrator","rating table exact owner");
    const result=(await r.query(
      "SELECT has_table_privilege(current_user,$1,'SELECT') AS raw," +
      "has_any_column_privilege(current_user,$1,'SELECT') AS cols",[table])).rows[0];
    eq(result,{raw:false,cols:false},"R raw table SELECT denied");
  }
  for (const signature of stage==="157"?[...newWriters,projection,phase]:newWriters) {
    const result=(await r.query(
      "SELECT to_regprocedure($1) IS NOT NULL AS installed," +
      "COALESCE(has_function_privilege(current_user,to_regprocedure($1)," +
      "'EXECUTE'),false) AS granted",[signature])).rows[0];
    eq(result,stage==="157"?{installed:true,granted:false}:
      {installed:false,granted:false},"dormant/absent new ABI");
  }
}
const m=new pg.Client({connectionString:migratorUrl,connectionTimeoutMillis:5000});
const r=new pg.Client({connectionString:runtimeUrl,connectionTimeoutMillis:5000});
let step="CONNECT";
try {
  await m.connect();
  await r.connect();
  await m.query("SET statement_timeout='12s'");
  await r.query("SET statement_timeout='12s'");
  step="OWNERSHIP_AND_LEGACY_READINESS";
  await verify(m,r);
  step="CATALOG_SNAPSHOT";
  const catalog=await fingerprint(m);
  console.log(JSON.stringify({result:"PASS",stage,catalogSha256:catalog.sha256,
    ownerContract:"PASS",legacySqlReadiness:"PASS",inventory:catalog}));
} catch (error) {
  console.error(JSON.stringify({result:"FAIL",stage,step,
    code:error.code??null}));
  process.exitCode=1;
} finally {
  await r.end().catch(()=>undefined);
  await m.end().catch(()=>undefined);
}
