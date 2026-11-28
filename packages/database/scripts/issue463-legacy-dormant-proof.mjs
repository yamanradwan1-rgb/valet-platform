// OC-02: execute only between P7 PREPARE and Option C protected cutover.
// A deliberately accidental 4-arg grant is revoked before leaving this step.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";
import {
  assertRatingFeedbackDisposableTarget,
  readRatingFeedbackProvisionConfiguration,
} from "./rating-feedback-provision-config.mjs";
import { readRatingFeedbackGrantStage } from "./rating-feedback-provision-state.mjs";
import { assertMigrationTarget } from "../../../apps/api/tools/issue463-browser-proof-migration.mjs";
import {
  assertLocalDocker, assertOwnedContainer,
} from "../../../apps/api/tools/issue463-browser-proof-docker.mjs";

const root = resolve(fileURLToPath(new URL("../../../", import.meta.url)));
const env = process.env;
const config = readRatingFeedbackProvisionConfiguration(env);
if (env.RATING_FEEDBACK_STAGE !== "PREPARE" ||
    env.ISSUE463_BROWSER_QA !== "I_OWN_DISPOSABLE_463" ||
    env.CI !== undefined ||
    !/^[a-f0-9]{32}$/.test(env.ISSUE463_P7_OWNER ?? "") ||
    !/^[a-f0-9]{64}$/.test(env.ISSUE463_P7_CONTAINER ?? "") ||
    !/^[a-f0-9]{40}$/.test(env.ISSUE463_P7_CANDIDATE ?? "") ||
    config.expectedDatabase !== "issue463_p7_" + env.ISSUE463_P7_OWNER.slice(0, 12)) {
  throw Error("Issue463 dormant proof requires the exact owned P7 PREPARE stage.");
}

function git(args) {
  return execFileSync("git", args, {
    cwd: root, encoding: "utf8", timeout: 10000, windowsHide: true,
  }).trim();
}
if (git(["rev-parse", "HEAD"]) !== env.ISSUE463_P7_CANDIDATE ||
    git(["status", "--porcelain"]) !== "") {
  throw Error("Issue463 dormant proof requires clean exact committed candidate.");
}
assertLocalDocker();
const inspected = JSON.parse(execFileSync("docker", [
  "inspect", env.ISSUE463_P7_CONTAINER,
], { encoding: "utf8", timeout: 10000, windowsHide: true }));
if (inspected.length !== 1) throw Error("Issue463 ambiguous disposable container.");
const port = assertOwnedContainer(inspected[0],
  env.ISSUE463_P7_CONTAINER, env.ISSUE463_P7_OWNER);
for (const key of ["DATABASE_URL", "MIGRATION_DATABASE_URL"]) {
  const url = new URL(env[key]);
  if (url.protocol !== "postgresql:" || url.hostname !== "127.0.0.1" ||
      url.port !== String(port) || url.pathname !== "/" + config.expectedDatabase ||
      !url.password || url.search || url.hash) {
    throw Error("Issue463 dormant proof refuses external database URL.");
  }
}
await assertMigrationTarget(root, env, true);

const client = new pg.Client({ connectionString: env.MIGRATION_DATABASE_URL });
const runtime = new pg.Client({ connectionString: env.DATABASE_URL });
const signatures = [
  "public.guest_rating_submit(text,integer,text,uuid)",
  "public.guest_browser_rating_submit(text,integer,text,uuid)",
];
let assertions = 0;
let granted = false;
let primary;
const eq = (actual, expected, reason) => {
  assert.deepEqual(actual, expected, reason);
  assertions++;
};
async function checkGrants(expected) {
  const result = await client.query(
    "SELECT has_function_privilege($1,$2,'EXECUTE') AS permitted",
    [config.runtimeRole, signatures[0]]);
  eq(result.rows[0].permitted, expected, "exact 4-arg runtime grant");
}

try {
  await client.connect();
  await runtime.connect();
  await client.query("SET statement_timeout='5s'");
  await runtime.query("SET statement_timeout='5s'");
  await assertRatingFeedbackDisposableTarget(client, config);
  const phase = await client.query("SELECT public.rating_feedback_is_protected() AS ok");
  eq(phase.rows[0].ok, false, "real LEGACY boundary");
  eq(await readRatingFeedbackGrantStage(client, config.runtimeRole), "PREPARE",
    "initial dormant role grants");
  const before = (await client.query(
    "SELECT count(*)::integer AS n FROM public.guest_ratings")).rows[0].n;
  const legacy = await runtime.query(
    "SELECT result_code FROM public.guest_rating_submit($1::text,$2::integer)",
    ["Z".repeat(43), 5]);
  eq(legacy.rows[0].result_code, "INVALID_ACCESS", "old 2-arg ABI still callable");
  await checkGrants(false);

  // This isolated DB has not started any browser/API test traffic yet.
  await client.query("BEGIN");
  try {
    for (const signature of signatures) {
      await client.query(`GRANT EXECUTE ON FUNCTION ${signature} TO ${config.runtimeRole}`);
    }
    await client.query("COMMIT");
    granted = true;
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});
    throw error;
  }
  await checkGrants(true);
  const denied = await runtime.query(
    "SELECT result_code FROM public.guest_rating_submit($1::text,$2::integer,$3::text,$4::uuid)",
    ["Z".repeat(43), 5, "synthetic attempt", "00000000-0000-4000-8000-000000009999"]);
  eq(denied.rows[0].result_code, "FEEDBACK_UNAVAILABLE",
    "LEGACY stays dormant despite accidental runtime 4-arg EXECUTE");
  const after = (await client.query(
    "SELECT count(*)::integer AS n FROM public.guest_ratings")).rows[0].n;
  eq(after, before, "dormant invocation did not create rating");
} catch (error) {
  primary = error;
} finally {
  if (granted) {
    try {
      await client.query("BEGIN");
      for (const signature of signatures) {
        await client.query(`REVOKE EXECUTE ON FUNCTION ${signature} FROM ${config.runtimeRole}`);
      }
      await client.query("COMMIT");
      await checkGrants(false);
      eq(await readRatingFeedbackGrantStage(client, config.runtimeRole),
        "PREPARE", "cleanup restored exact dormant stage");
    } catch (error) {
      await client.query("ROLLBACK").catch(() => {});
      primary ??= error;
    }
  }
  await runtime.end().catch(() => {});
  await client.end().catch(() => {});
}
if (primary) {
  console.error(JSON.stringify({ result: "FAIL", assertions,
    message: "Issue463 LEGACY dormant proof failed or cleanup was incomplete" }));
  process.exitCode = 1;
} else {
  console.log(JSON.stringify({ result: "PASS", assertions,
    stage: "PREPARE", accidentalGrantRestored: true, release: false }));
}
