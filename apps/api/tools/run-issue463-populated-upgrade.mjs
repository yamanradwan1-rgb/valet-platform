import console from "node:console";
/** W20: --check source only; --execute or --execute-mixed after Prime DB approval.
 * Exact HEAD via ISSUE463_W20_EXPECTED_CANDIDATE; executable opt-in via
 * ISSUE463_W20_BOOTSTRAP=I_OWN_DISPOSABLE_463_UPGRADE.
 * Never provide external database/Docker URLs or credentials. */
import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import {
  existsSync, mkdtempSync, rmSync,
} from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { tmpdir } from "node:os";
import process from "node:process";
import { fileURLToPath } from "node:url";

import {
  P7_IMAGE, assertLocalDocker, bootstrapOwnedDatabase, createOwnedPg17,
  removeOwnedContainer,
} from "./issue463-browser-proof-docker.mjs";
import {
  createP7Credentials, newP7Passwords,
} from "./issue463-browser-proof-bootstrap.mjs";
import { assertMigrationTarget } from "./issue463-browser-proof-migration.mjs";
import {
  attestLegacyBinaryBaseline, committedUpgradeManifest, stageCommittedUpgrade,
} from "./issue463-w20-populated-source.mjs";
import { startOldBinaryProof } from "./issue463-w20-old-proof.mjs";
import { runW20Process } from "./issue463-w20-process.mjs";
import { createCatalogReplay } from "./issue463-w20-catalog-replay.mjs";
const root = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
const cli = join(root, "packages/database/node_modules/prisma/build/index.js");
const config = join(root,
  "packages/database/issue463-w20-populated-upgrade.prisma.config.ts");
const helper = join(root, "packages/database/scripts/issue463-populated-upgrade-proof.mjs");
const catalogHelper = join(root,
  "packages/database/scripts/issue463-populated-catalog-proof.mjs");
const optIn = "I_OWN_DISPOSABLE_463_UPGRADE";
const incomingSecrets = [
  "DATABASE_URL", "MIGRATION_DATABASE_URL", "STAFF_AUTH_WRITER_DATABASE_URL",
  "MFA_WRITER_DATABASE_URL", "MANAGEMENT_WRITER_DATABASE_URL",
  "RATING_FEEDBACK_APPROVER_DATABASE_URL",
  "RATING_FEEDBACK_EXECUTOR_DATABASE_URL",
  "ANTI_ABUSE_HMAC_SECRET_B64URL", "ANTI_ABUSE_SQL_PROOF_SECRET_B64URL",
  "MFA_ACTIVITY_PROOF_SECRET_B64URL",
  "ISSUE463_P7_OWNER", "ISSUE463_P7_CONTAINER", "ISSUE463_P7_CANDIDATE",
  "ISSUE463_W20_STAGE_ROOT", "RATING_FEEDBACK_ATTESTED_DATABASE",
  "RATING_FEEDBACK_ATTESTED_SYSTEM_IDENTIFIER",
];
const forbiddenDocker = ["DOCKER_HOST", "DOCKER_CONTEXT", "DOCKER_CONFIG"];
function git(args) {
  return execFileSync("git", args, {
    cwd: root, windowsHide: true, encoding: "utf8", timeout: 10000,
  }).trim();
}
function exactSource() {
  const expected = process.env.ISSUE463_W20_EXPECTED_CANDIDATE;
  if (!/^[a-f0-9]{40}$/u.test(expected ?? "") ||
      git(["rev-parse", "HEAD"]) !== expected ||
      git(["status", "--porcelain"]) !== "") {
    throw Error("Issue463 W20 requires the clean exact approved source commit.");
  }
  return expected;
}

function rejectExternalTargets() {
  if (process.env.ISSUE463_W20_BOOTSTRAP !== optIn ||
      process.env.NODE_ENV === "production" ||
      process.env.CI !== undefined || process.env.GITHUB_ACTIONS !== undefined ||
      [...incomingSecrets, ...forbiddenDocker].some(
        (name) => process.env[name] !== undefined)) {
    throw Error("Issue463 W20 execution requires explicit disposable opt-in.");
  }
}

function stageDir(owner) {
  return mkdtempSync(join(tmpdir(),
    "issue463-w20-populated-" + owner.slice(0, 12) + "-"));
}

function cleanupStage(path, owner) {
  if (resolve(dirname(path)) !== resolve(tmpdir()) ||
      !basename(path).startsWith(
        "issue463-w20-populated-" + owner.slice(0, 12) + "-")) {
    throw Error("Issue463 W20 refuses to remove unowned staging directory.");
  }
  rmSync(path, { recursive: true, force: true });
  if (existsSync(path)) {
    throw Error("Issue463 W20 temporary staging cleanup failed.");
  }
}

const runProcess = (label, argv, env, state, timeoutMs, diagnose = false) =>
  runW20Process(root, label, argv, env, state, timeoutMs, diagnose);

async function officialDeploy(env, state) {
  return runProcess("official Prisma migrate deploy",
    [process.execPath, cli, "migrate", "deploy", "--config", config],
    env, state, 600000);
}

async function officialRuntimeProvision(env, state, stage) {
  const result = await runProcess("official runtime role provision at " + stage,
    [process.execPath, "scripts/provision-runtime-role.mjs"],
    env, state, 180000, true);
  if (!result.stdout.includes("VAYLET runtime database role provisioned.")) {
    throw Error("Issue463 W20 official runtime provision receipt missing.");
  }
  return result.durationMs;
}

async function officialS04Key(env, state, stage) {
  await runProcess("official S04 proof key at " + stage,
    [process.execPath, "scripts/provision-s04-proof-key.mjs"],
    env, state, 120000, true);
}

async function officialStaffWriter(env, state, stage) {
  const result = await runProcess("official Staff Auth writer at " + stage,
    [process.execPath, "scripts/provision-staff-auth-writer-role.mjs"],
    env, state, 180000, true);
  if (!result.stdout.includes(
    "Dedicated Staff Auth writer role provisioned and verified.")) {
    throw Error("Issue463 W20 Staff Auth writer receipt missing at " + stage);
  }
  return result.durationMs;
}

const proveIdempotentProvision = createCatalogReplay({
  runProcess, catalogHelper, officialS04Key, officialRuntimeProvision,
  officialStaffWriter,
});

async function assertPhase(phase, env, state) {
  const result = await runProcess("historical upgrade " + phase,
    [process.execPath, helper, "--" + phase], env, state, 120000);
  const expectation = phase === "before" ?
    /"result":"PASS","assertions":16,"state":"155_POPULATED","expectedMigrations":155,"runtime":"issue463_p7_runtime"/u :
    /"result":"PASS","assertions":20,"state":"157_UPGRADED","expectedMigrations":157,"runtime":"issue463_p7_runtime"/u;
  if (!expectation.test(result.stdout)) {
    throw Error("Issue463 W20 historical " + phase + " receipt missing.");
  }
  return result.durationMs;
}

async function execute(candidate, manifest, mixed) {
  rejectExternalTargets();
  if (!existsSync(cli) || !existsSync(config) ||
      !existsSync(helper) || !existsSync(catalogHelper)) {
    throw Error("Issue463 W20 pinned Prisma or proof scripts are missing.");
  }
  const pinned = execFileSync(process.execPath, ["-p",
    "require('./packages/database/node_modules/prisma/package.json').version"], {
    cwd: root, encoding: "utf8", timeout: 10000, windowsHide: true,
  }).trim();
  if (pinned !== "7.9.1") {
    throw Error("Issue463 W20 requires pinned Prisma 7.9.1.");
  }
  assertLocalDocker();
  const owner = randomBytes(16).toString("hex");
  const passwords = newP7Passwords();
  const state = { interrupted: false, child: null, stopChild: null };
  const onSignal = () => {
    state.interrupted = true;
    state.stopChild?.();
    state.stopOldApi?.();
  };
  process.on("SIGINT", onSignal);
  process.on("SIGTERM", onSignal);
  let allocation;
  let temporary;
  let problem;
  let result;
  let mixedProof;
  try {
    temporary = stageDir(owner);
    stageCommittedUpgrade(root, temporary, manifest);
    const target = await createOwnedPg17(owner, passwords.postgres,
      (created) => { allocation = created; });
    const database = await bootstrapOwnedDatabase(target, owner, passwords);
    const credentials = createP7Credentials(root, owner, {
      ...target, candidate, systemId: database.systemId,
    }, database.database, passwords);
    const env = {
      ...credentials.env,
      ISSUE463_W20_STAGE_ROOT: temporary,
      PRISMA_HIDE_UPDATE_MESSAGE: "1",
      NO_COLOR: "1",
    };
    const fresh = await assertMigrationTarget(root, env, false);
    if (fresh !== 157) throw Error("Issue463 W20 source inventory changed.");
    const first = await officialDeploy(env, state);
    await officialS04Key(env, state, 155);
    const beforeProvision = await officialRuntimeProvision(env, state, 155);
    if (mixed) await officialStaffWriter(env, state, 155);
    const beforeMs = await assertPhase("before", env, state);
    const catalog155 = await proveIdempotentProvision(155, env, state, mixed);
    let oldBefore;
    if (mixed) {
      mixedProof = await startOldBinaryProof(root, env, owner, manifest, state);
      oldBefore = await mixedProof.verify("before");
    }
    stageCommittedUpgrade(root, temporary, manifest, true);
    const second = await officialDeploy(env, state);
    await officialS04Key(env, state, 157);
    const afterProvision = await officialRuntimeProvision(env, state, 157);
    if (mixed) await officialStaffWriter(env, state, 157);
    const afterMs = await assertPhase("after", env, state);
    const catalog157 = await proveIdempotentProvision(157, env, state, mixed);
    const oldAfter = mixed ? await mixedProof.verify("after") : undefined;
    result = {
      result: "PASS", candidate,
      historicalManifestSha256: manifest.historicalManifestHash,
      sourceManifestSha256: manifest.manifestHash,
      image: P7_IMAGE, container: target.id, systemId: database.systemId,
      beforeMigrations: 155, afterMigrations: 157,
      engine: "Prisma migrate deploy (twice)",
      oldApiMixedVersion: mixed ? { oldBefore, oldAfter,
        sameProcessPid: mixedProof.pid,
        oldSourceCommit: mixedProof.oldSourceCommit } : undefined,
      runtime: "issue463_p7_runtime", runtimeProvisionedBothStages: true,
      officialProvisionReplay: { stage155: catalog155, stage157: catalog157 },
      durationMs: { migrate155: first.durationMs,
        provision155: beforeProvision, before: beforeMs,
        migrate157: second.durationMs, provision157: afterProvision,
        after: afterMs },
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : "";
    problem = message.startsWith("Issue463 W20") ? message :
      "Issue463 W20 populated migration proof did not pass.";
  } finally {
    try {
      if (mixedProof) await mixedProof.close();
    } catch {
      problem = "Issue463 W20 exact old API/worktree cleanup not verified.";
    } finally {
      try {
        if (allocation?.id) removeOwnedContainer(allocation, owner);
      } catch {
        problem = "Issue463 W20 exact owned database cleanup not verified.";
      } finally {
        try { if (temporary) cleanupStage(temporary, owner); }
        catch { problem = "Issue463 W20 exact staging cleanup not verified."; }
      }
    }
    process.off("SIGINT", onSignal);
    process.off("SIGTERM", onSignal);
  }
  if (problem || !result) throw Error(problem ??
    "Issue463 W20 populated migration proof has no complete result.");
  console.log(JSON.stringify({ ...result, cleanup: "verified" }));
}

async function main() {
  const option = process.argv[2];
  if (process.argv.length !== 3 ||
    !["--check", "--execute", "--execute-mixed"].includes(option))
    throw Error("Issue463 W20 use --check, --execute or --execute-mixed.");
  const candidate = exactSource();
  const manifest = committedUpgradeManifest(root);
  const baseline = attestLegacyBinaryBaseline(root, manifest);
  if (option === "--check") {
    const owner = randomBytes(16).toString("hex");
    const temporary = stageDir(owner);
    try {
      stageCommittedUpgrade(root, temporary, manifest);
      stageCommittedUpgrade(root, temporary, manifest, true);
    } finally { cleanupStage(temporary, owner); }
    console.log(JSON.stringify({ result: "PASS", candidate,
      historical: 155, upgraded: 157,
      oldBinarySource: baseline,
      historicalManifestSha256: manifest.historicalManifestHash,
      sourceManifestSha256: manifest.manifestHash,
      staging: "verified and removed", databaseExecuted: false }));
  } else await execute(candidate, manifest, option === "--execute-mixed");
}

main().catch((error) => {
  const safe = error instanceof Error && error.message.startsWith("Issue463") ?
    error.message : "Issue463 W20 protected preflight/runner failed.";
  console.error(safe);
  process.exitCode = 1;
});
