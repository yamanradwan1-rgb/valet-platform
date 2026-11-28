// Controlled fixture timing only. No database command runs without explicit
// Prime approval and a clean source SHA. No current/historical files are edited.
import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { createRequire } from "node:module";
import {
  existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync,
  rmSync, symlinkSync,
} from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createHash } from "node:crypto";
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
import {
  dbUrl, removeFixture, verifyMigrationHistory,
} from "./issue463-w17-fixture-ab-database.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const { Pool } = createRequire(join(root, "packages/database/package.json"))("pg");
const safeIdentifier = /^[a-z_][a-z0-9_]{0,62}$/u;
const sha256 = (data) => createHash("sha256").update(data).digest("hex");
const time = () => Number(process.hrtime.bigint()) / 1e6;
const secret = () => randomBytes(32).toString("hex");
const elapsed = (start) => Math.round((time() - start) * 10) / 10;
const signalState = { interrupted: false };
const signalInterrupt = () => { signalState.interrupted = true; };
const run = async (argv, options) => {
  if (signalState.interrupted) {
    throw new Error("AB_INTERRUPTED");
  }
  const value = await execute(argv, {
    ...options, timeoutMs: 180_000, maxBytes: 100_000,
  });
  // Child stdout/stderr can contain passwords, SQL text or URLs.
  if (value.code !== 0 || value.timedOut || value.truncated) {
    throw new Error(`AB_COMMAND_FAILED code=${String(value.code)}
      timedOut=${value.timedOut} truncated=${value.truncated}`);
  }
  if (signalState.interrupted) throw new Error("AB_INTERRUPTED");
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

async function materializeSnapshot(scratch, arm) {
  const snapshot = join(scratch, arm);
  mkdirSync(snapshot);
  const archive = join(scratch, arm + ".tar");
  // Hold executable/provisioning source constant at the current reviewed
  // revision; only the exact official migration archive changes by arm.
  // The historical baseline differs in an imported provisioning ACL helper.
  await run(["git", "-C", root, "archive", "--format=tar",
    "--output", archive, W17_AB_SOURCES.current157,
    "package.json", "pnpm-lock.yaml", "pnpm-workspace.yaml",
    "packages/database"]);
  await run(["tar", "-xf", archive, "-C", snapshot]);
  rmSync(archive);
  if (arm === "baseline155") {
    const historical = join(scratch, "baseline-migrations.tar");
    await run(["git", "-C", root, "archive", "--format=tar",
      "--output", historical, W17_AB_SOURCES.baseline155,
      "packages/database/prisma/migrations"]);
    // Only transient archived copies are replaced. Never alter any Git source,
    // checked-in migration or historical migration SQL bytes.
    rmSync(join(snapshot, "packages/database/prisma/migrations"),
      { recursive: true, force: true });
    await run(["tar", "-xf", historical, "-C", snapshot]);
    rmSync(historical);
  }
  const mainModules = join(root, "node_modules");
  const databaseModules = join(root, "packages/database/node_modules");
  if (!existsSync(mainModules) || !existsSync(databaseModules)) {
    throw new Error("Pinned local dependency installation missing.");
  }
  symlinkSync(mainModules, join(snapshot, "node_modules"),
    process.platform === "win32" ? "junction" : "dir");
  symlinkSync(databaseModules, join(snapshot, "packages/database/node_modules"),
    process.platform === "win32" ? "junction" : "dir");
  const dirs = readdirSync(join(snapshot, "packages/database/prisma/migrations"),
    { withFileTypes: true }).filter((entry) => entry.isDirectory());
  if (dirs.length !== (arm === "baseline155" ? 155 : 157)) {
    throw new Error("Git archive migration inventory differs from source pin.");
  }
  const inventory = new Map(dirs.map((entry) => [
    entry.name, sha256(readFileSync(join(
      snapshot, "packages/database/prisma/migrations", entry.name, "migration.sql",
    ))),
  ]));
  return { snapshot, inventory };
}

async function executePnpm(snapshot, task, env) {
  const args = ["--filter", "@valet/database", task];
  await run(process.platform === "win32"
    ? ["cmd.exe", "/d", "/c", "pnpm.cmd", ...args]
    : ["pnpm", ...args], { cwd: snapshot, env });
}

async function oneFixture(identity, source, item) {
  if (signalState.interrupted) throw new Error("AB_INTERRUPTED");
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
    const bootstrap = new Pool({ connectionString: dbUrl(identity, "valet",
      "valet", identity.migratorSecret), max: 2 });
    try { await bootstrap.query(`CREATE DATABASE "${name}"`); }
    finally { await bootstrap.end(); }
    measured.ms.create = elapsed(start);
    const migrateStart = time();
    await executePnpm(source.snapshot, "migrate:deploy", env);
    measured.ms.migrate = elapsed(migrateStart);
    measured.migrations = await verifyMigrationHistory(
      migratorUrl, source.inventory, name,
    );
    const provisionStart = time();
    await executePnpm(source.snapshot, "runtime:provision", env);
    measured.ms.provision = elapsed(provisionStart);
  } catch (error) {
    problem = error;
  } finally {
    const teardownStart = time();
    try { await removeFixture(identity, name, runtimeRole); }
    catch {
      problem ??= new Error("Owned fixture teardown failed.");
    }
    measured.ms.teardown = elapsed(teardownStart);
  }
  if (problem) throw problem;
  return measured;
}

async function main() {
  const sourceAttestation = preflightExecution();
  if (!sourceAttestation) return;
  process.on("SIGINT", signalInterrupt);
  process.on("SIGTERM", signalInterrupt);
  const identity = createIdentity();
  identity.databaseNames = [];
  let scratch, verifiedCleanup = false;
  const records = [];
  try {
    const parent = join(root, "tmp");
    mkdirSync(parent, { recursive: true });
    scratch = mkdtempSync(join(parent, "issue463-w17-ab-"));
    const snapshots = {};
    for (const arm of Object.keys(W17_AB_SOURCES)) {
      snapshots[arm] = await materializeSnapshot(scratch, arm);
    }
    await checkLocalDocker();
    await launchOwned(identity);
    const control = await ownedPsql(identity,
      "SELECT system_identifier::text FROM pg_control_system();");
    const sysid = control.stdout.match(/\b[0-9]{15,20}\b/u)?.[0];
    if (!sysid) throw new Error("Owned PG17 system identifier missing.");
    identity.systemId = sysid;
    await bootstrapExactCiRoles(identity);
    for (const item of alternatingFixtures(4)) {
      records.push(await oneFixture(identity, snapshots[item.arm], item));
    }
    if (signalState.interrupted) throw new Error("AB_INTERRUPTED");
  } finally {
    try { await destroyOwned(identity); verifiedCleanup = true; }
    finally {
      if (scratch) rmSync(scratch, { recursive: true, force: true });
      process.off("SIGINT", signalInterrupt);
      process.off("SIGTERM", signalInterrupt);
    }
  }
  if (!verifiedCleanup || records.length !== 8) {
    throw new Error("A/B fixture timing lacked verified cleanup or measurements.");
  }
  console.log("W17_AB_FINAL " + JSON.stringify({
    source: sourceAttestation, pgMajor: 17,
    pgSystemId: identity.systemId, dockerImageId:
      "sha256:ab20e934b27ba3ff927c1b4c9ff8cf6c32f315f743efe68dd3441182a87fb085",
    schedule: records, summary: summarizeFixtureTimings(records),
    ownedCleanup: "VERIFIED", phase: "TEST_ONLY", release: false,
  }));
}

await main().catch(() => {
  // No subprocess content, credentials, database URLs, or test SQL in stderr.
  console.error("W17_AB_FAILED: source, fixture, execution or cleanup invariant.");
  process.exitCode = 1;
});
