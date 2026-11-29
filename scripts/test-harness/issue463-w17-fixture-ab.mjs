// Controlled fixture timing only. No database command runs without explicit
// Prime approval and a clean source SHA. No current/historical files are edited.
import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { createRequire } from "node:module";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  abContext, abFailure, abReceipt,
} from "./issue463-w17-fixture-ab-diagnostics.mjs";
import {
  attestFixtureSources, alternatingFixtures, summarizeFixtureTimings,
  W17_AB_SOURCES,
} from "./issue463-w17-fixture-ab-plan.mjs";
import { bootstrapExactCiRoles } from "./issue463-w9-proof-bootstrap.mjs";
import {
  checkLocalDocker, containerDetails, createIdentity, destroyOwned,
  launchOwned, ownedPsql,
} from "./issue463-w9-proof-docker.mjs";
import { execute } from "./issue463-w9-proof-process.mjs";
import { materializeSnapshot } from "./issue463-w17-fixture-ab-snapshots.mjs";
import { provisionAbFixture } from "./issue463-w17-fixture-ab-provision.mjs";
import {
  dbUrl, removeFixture, verifyMigrationHistory,
} from "./issue463-w17-fixture-ab-database.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const { Pool } = createRequire(join(root, "packages/database/package.json"))("pg");
const safeIdentifier = /^[a-z_][a-z0-9_]{0,62}$/u;
const time = () => Number(process.hrtime.bigint()) / 1e6;
const secret = () => randomBytes(32).toString("hex");
const elapsed = (start) => Math.round((time() - start) * 10) / 10;
const signalState = { interrupted: false };
const signalInterrupt = () => { signalState.interrupted = true; };
let activeStep = abContext("source_preflight");
async function stage(name, action, arm = null, index = null) {
  activeStep = abContext(name, arm, index);
  try { return await action(); }
  catch (error) { throw abFailure(error, activeStep); }
}
function childError(code, exitCode = null) {
  const error = new Error("A/B child execution result");
  error.code = code;
  error.exitCode = exitCode;
  return error;
}
const run = async (argv, options) => {
  if (signalState.interrupted) {
    throw childError("AB_INTERRUPTED");
  }
  let value;
  try {
    value = await execute(argv, {
      ...options, timeoutMs: 180_000, maxBytes: 100_000,
    });
  } catch (error) {
    // The shared child wrapper reports spawn failure as a short fixed phrase.
    // Recognize only exact enumerated OS codes; never echo arbitrary messages.
    const match = typeof error?.message === "string" &&
      /^Process could not start: (ENOENT|EACCES|EPERM|EINVAL|ENOTDIR)$/u
        .exec(error.message);
    if (match) throw childError(match[1]);
    throw error;
  }
  // Child stdout/stderr can contain passwords, SQL text or URLs.
  if (value.timedOut) throw childError("AB_CHILD_TIMEOUT");
  if (value.truncated) throw childError("AB_CHILD_OUTPUT_LIMIT");
  if (value.code !== 0) throw childError("AB_CHILD_EXIT", value.code);
  if (signalState.interrupted) throw childError("AB_INTERRUPTED");
};

function preflightExecution() {
  const version = attestFixtureSources(root);
  if (process.argv.includes("--preflight")) {
    console.log("W17_AB_SOURCE_PREFLIGHT " + JSON.stringify(version));
    return null;
  }
  const expected = process.env.ISSUE463_W17_AB_EXPECTED_RUNNER;
  if (process.argv.length !== 2 ||
      process.env.ISSUE463_W17_AB_DISPOSABLE !== "PRIME_AUTHORIZED_OWNED_PG17" ||
      process.env.NODE_ENV === "production" ||
      process.env.CI !== undefined || process.env.GITHUB_ACTIONS !== undefined ||
      ["DATABASE_URL", "MIGRATION_DATABASE_URL", "TEST_DATABASE_URL",
        "DOCKER_HOST", "DOCKER_CONTEXT", "DOCKER_CONFIG",
      ].some((name) => process.env[name] !== undefined) ||
      !/^[a-f0-9]{40}$/u.test(expected ?? "")) {
    throw new Error("MA11 fixture A/B lacks independent Prime authorization.");
  }
  const rev = execFileSync("git", ["rev-parse", "HEAD"], {
    cwd: root, encoding: "utf8", windowsHide: true,
  }).trim();
  const dirty = execFileSync("git", ["status", "--porcelain"], {
    cwd: root, encoding: "utf8", windowsHide: true,
  }).trim();
  if (rev !== expected || dirty !== "") {
    throw new Error("MA11 fixture A/B requires an exact clean runner commit.");
  }
  return version;
}

function cleanEnvironment(snapshot, url, runtimeUrl, managementUrl) {
  const keep = new Set([
    "path", "pathext", "systemroot", "windir", "tmp", "temp", "home",
    "userprofile", "appdata", "localappdata", "pnpm_home", "comspec",
    "lang", "npm_config_store_dir",
  ]);
  const base = Object.fromEntries(Object.entries(process.env).filter(
    ([key]) => keep.has(key.toLowerCase()),
  ));
  return {
    ...base, NODE_ENV: "test", NO_COLOR: "1",
    PRISMA_HIDE_UPDATE_MESSAGE: "1", VAYLET_TEST_POSTGRES_CONNECTION_LIMIT: "8",
    DOTENV_CONFIG_PATH: join(snapshot, ".issue463-w17-no-inherited-env"),
    MIGRATION_DATABASE_URL: url,
    TEST_DATABASE_URL: url,
    DATABASE_URL: runtimeUrl,
    MANAGEMENT_WRITER_DATABASE_URL: managementUrl,
    ANTI_ABUSE_SQL_PROOF_SECRET_B64URL: randomBytes(32).toString("base64url"),
  };
}

async function executePnpm(snapshot, args, env) {
  await run(process.platform === "win32"
    ? ["cmd.exe", "/d", "/c", "pnpm.cmd", ...args]
    : ["pnpm", ...args], { cwd: snapshot, env });
}

async function oneFixture(identity, source, item) {
  const { arm, index } = item;
  await stage("fixture_identity", async () => {
    if (signalState.interrupted) throw childError("AB_INTERRUPTED");
    const details = await containerDetails(identity.containerId);
    if (details.Id !== identity.containerId ||
        details.Image !==
          "sha256:ab20e934b27ba3ff927c1b4c9ff8cf6c32f315f743efe68dd3441182a87fb085" ||
        details.Config?.Labels?.["vaylet.issue463.w9.owner"] !== identity.owner ||
        details.State?.Status !== "running" ||
        details.NetworkSettings?.Ports?.["5432/tcp"]?.[0]?.HostIp !== "127.0.0.1" ||
        Number(details.NetworkSettings?.Ports?.["5432/tcp"]?.[0]?.HostPort) !==
          identity.port) {
      throw new Error("A/B disposable PG17 identity/port changed between fixtures.");
    }
  }, arm, index);
  const name = `w17_ab_${identity.prefix}_${item.index}`;
  const runtimeRole = `w17_ab_role_${identity.prefix}_${item.index}`;
  if (!safeIdentifier.test(name) || !safeIdentifier.test(runtimeRole)) {
    throw new Error("Generated test-only SQL identifier invalid.");
  }
  const migratorUrl = dbUrl(identity, name, "valet", identity.migratorSecret);
  const runtimeUrl = dbUrl(identity, name, runtimeRole, secret());
  const managementUrl = dbUrl(identity, name,
    "vaylet_management_writer", identity.managementSecret);
  const env = cleanEnvironment(source.snapshot, migratorUrl, runtimeUrl, managementUrl);
  const measured = { ...item, migrations: 0, ms: {} };
  let problem;
  try {
    const start = time();
    await stage("fixture_create", async () => {
      const bootstrap = new Pool({ connectionString: dbUrl(identity, "valet",
        "valet", identity.migratorSecret), max: 2 });
      try { await bootstrap.query(`CREATE DATABASE "${name}"`); }
      finally { await bootstrap.end(); }
    }, arm, index);
    measured.ms.create = elapsed(start);
    const migrateStart = time();
    await stage("fixture_migrate", () =>
      executePnpm(source.snapshot,
        ["--filter", "@valet/database", "migrate:deploy"], env), arm, index);
    measured.ms.migrate = elapsed(migrateStart);
    measured.migrations = await stage("fixture_history", () =>
      verifyMigrationHistory(migratorUrl, source.inventory, name), arm, index);
    const provisionStart = time();
    // The CI child hook supplies this S04 proof key during the measured
    // ShiftTestContext provision phase. This isolated runner intentionally
    // has no CI hook; run the official provisioner explicitly for BOTH arms.
    await provisionAbFixture({
      snapshot: source.snapshot, env, arm, index,
      stage, runPnpm: executePnpm,
    });
    measured.ms.provision = elapsed(provisionStart);
  } catch (error) {
    problem = error;
  } finally {
    const teardownStart = time();
    try {
      await stage("fixture_teardown", () =>
        removeFixture(identity, name, runtimeRole, {
          stage: (name, operation) => stage(name, operation, arm, index),
        }), arm, index);
    } catch (error) {
      problem ??= error;
    }
    measured.ms.teardown = elapsed(teardownStart);
  }
  if (problem) throw problem;
  return measured;
}

async function main() {
  const sourceAttestation = await stage("source_preflight", () => preflightExecution());
  if (!sourceAttestation) return;
  process.on("SIGINT", signalInterrupt);
  process.on("SIGTERM", signalInterrupt);
  const identity = createIdentity();
  identity.databaseNames = [];
  let scratch, failure = null, dockerAttempted = false;
  const cleanup = { container: "NOT_ALLOCATED", scratch: "NOT_CREATED" };
  const records = [];
  try {
    const parent = join(root, "tmp");
    scratch = await stage("snapshot_extract", () => {
      mkdirSync(parent, { recursive: true });
      return mkdtempSync(join(parent, "issue463-w17-ab-"));
    });
    const snapshots = {};
    for (const arm of Object.keys(W17_AB_SOURCES)) {
      snapshots[arm] = await materializeSnapshot({
        root, scratch, arm, stage, run,
      });
    }
    await stage("docker_preflight", () => checkLocalDocker());
    dockerAttempted = true;
    await stage("docker_launch", () => launchOwned(identity));
    await stage("cluster_identity", async () => {
      const control = await ownedPsql(identity,
        "SELECT system_identifier::text FROM pg_control_system();");
      const sysid = control.stdout.match(/\b[0-9]{15,20}\b/u)?.[0];
      if (!sysid) throw new Error("Owned PG17 system identifier missing.");
      identity.systemId = sysid;
    });
    await stage("roles_bootstrap", () => bootstrapExactCiRoles(identity));
    for (const item of alternatingFixtures(4)) {
      records.push(await oneFixture(identity, snapshots[item.arm], item));
    }
    if (signalState.interrupted) throw childError("AB_INTERRUPTED");
  } catch (error) {
    failure = abFailure(error, activeStep);
  } finally {
    try {
      if (dockerAttempted) {
        await stage("container_cleanup", () => destroyOwned(identity));
        cleanup.container = "VERIFIED";
      }
    } catch (error) {
      cleanup.container = "UNVERIFIED";
      failure ??= abFailure(error, activeStep);
    }
    try {
      if (scratch) await stage("scratch_cleanup", () =>
        rmSync(scratch, { recursive: true, force: true }));
      cleanup.scratch = scratch ? "VERIFIED" : "NOT_CREATED";
    } catch (error) {
      cleanup.scratch = "UNVERIFIED";
      failure ??= abFailure(error, activeStep);
    }
    process.off("SIGINT", signalInterrupt);
    process.off("SIGTERM", signalInterrupt);
  }
  if (!failure && records.length !== 8) {
    failure = abFailure(new Error("Missing A/B measured rows"),
      abContext("final_receipt"));
  }
  if (failure) {
    console.error("W17_AB_FAILURE " + JSON.stringify(
      abReceipt(failure, cleanup, records)));
    process.exitCode = 1;
    return;
  }
  console.log("W17_AB_FINAL " + JSON.stringify({
    source: sourceAttestation, pgMajor: 17,
    pgSystemId: identity.systemId, dockerImageId:
      "sha256:ab20e934b27ba3ff927c1b4c9ff8cf6c32f315f743efe68dd3441182a87fb085",
    schedule: records, summary: summarizeFixtureTimings(records),
    ownedCleanup: "VERIFIED", phase: "TEST_ONLY", release: false,
  }));
}

await main().catch((error) => {
  // No subprocess content, credentials, database URLs, or test SQL in stderr.
  console.error("W17_AB_FAILURE " + JSON.stringify(abReceipt(
    abFailure(error, abContext("source_preflight")),
    { container: "NOT_ALLOCATED", scratch: "NOT_CREATED" },
  )));
  process.exitCode = 1;
});
