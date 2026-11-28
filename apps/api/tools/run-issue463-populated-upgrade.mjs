import console from "node:console";
import { setTimeout, clearTimeout } from "node:timers";
/**
 * W20 DB-01 official populated migration proof.
 * In a clean pinned worktree, after Prime authorizes its own DB window:
 *   ISSUE463_W20_EXPECTED_CANDIDATE=<exact SHA>
 *   node apps/api/tools/run-issue463-populated-upgrade.mjs --check
 *   ISSUE463_W20_BOOTSTRAP=I_OWN_DISPOSABLE_463_UPGRADE
 *   node apps/api/tools/run-issue463-populated-upgrade.mjs --execute
 * Do not supply database URLs, Docker endpoints or credentials.
 */
import { spawn, execFileSync } from "node:child_process";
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

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
const cli = join(root, "packages/database/node_modules/prisma/build/index.js");
const config = join(root,
  "packages/database/issue463-w20-populated-upgrade.prisma.config.ts");
const helper = join(root, "packages/database/scripts/issue463-populated-upgrade-proof.mjs");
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

async function runProcess(label, argv, env, state, timeoutMs) {
  if (state.interrupted) throw Error("Issue463 W20 interrupted before " + label);
  const started = Date.now();
  return new Promise((done, fail) => {
    const child = spawn(argv[0], argv.slice(1), {
      cwd: join(root, "packages/database"), env, windowsHide: true,
      stdio: ["ignore", "pipe", "pipe"],
    });
    state.child = child;
    let stdout = "";
    const collect = (buffer) => {
      stdout = (stdout + buffer.toString("utf8")).slice(-4000);
    };
    child.stdout?.on("data", collect);
    // Do not echo Prisma errors: a provider may include the connection URL.
    child.stderr?.on("data", () => {});
    let settled = false;
    const stop = () => {
      if (!child.pid || child.exitCode !== null || child.signalCode !== null) return;
      if (process.platform === "win32") {
        try {
          execFileSync("taskkill", ["/PID", String(child.pid), "/T", "/F"], {
            timeout: 5000, stdio: "ignore", windowsHide: true,
          });
        } catch { /* close event still determines success */ }
      } else child.kill("SIGTERM");
    };
    state.stopChild = stop;
    const deadline = setTimeout(() => {
      state.interrupted = true;
      stop();
    }, timeoutMs);
    const finish = (error) => {
      if (settled) return;
      settled = true;
      clearTimeout(deadline);
      state.child = null;
      state.stopChild = null;
      if (error) fail(error);
      else done({ stdout, durationMs: Date.now() - started });
    };
    child.once("error", () => finish(
      Error("Issue463 W20 failed to launch " + label)));
    child.once("close", (code) => finish(
      code === 0 && !state.interrupted ? null :
        Error("Issue463 W20 " + label + " failed with exit " + code)));
  });
}

async function officialDeploy(env, state) {
  return runProcess("official Prisma migrate deploy",
    [process.execPath, cli, "migrate", "deploy", "--config", config],
    env, state, 600000);
}

async function officialRuntimeProvision(env, state) {
  const result = await runProcess("official runtime role provision",
    [process.execPath, "scripts/provision-runtime-role.mjs"],
    env, state, 180000);
  if (!result.stdout.includes("VAYLET runtime database role provisioned.")) {
    throw Error("Issue463 W20 official runtime provision receipt missing.");
  }
  return result.durationMs;
}

async function assertPhase(phase, env, state) {
  const result = await runProcess("historical upgrade " + phase,
    [process.execPath, helper, "--" + phase], env, state, 120000);
  const expectation = phase === "before" ?
    /"result":"PASS","assertions":15,"state":"155_POPULATED","expectedMigrations":155,"runtime":"issue463_p7_runtime"/u :
    /"result":"PASS","assertions":19,"state":"157_UPGRADED","expectedMigrations":157,"runtime":"issue463_p7_runtime"/u;
  if (!expectation.test(result.stdout)) {
    throw Error("Issue463 W20 historical " + phase + " receipt missing.");
  }
  return result.durationMs;
}

async function execute(candidate, manifest) {
  rejectExternalTargets();
  if (!existsSync(cli) || !existsSync(config) || !existsSync(helper)) {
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
  const onSignal = () => { state.interrupted = true; state.stopChild?.(); };
  process.on("SIGINT", onSignal);
  process.on("SIGTERM", onSignal);
  let allocation;
  let temporary;
  let problem;
  let result;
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
    const beforeProvision = await officialRuntimeProvision(env, state);
    const beforeMs = await assertPhase("before", env, state);
    stageCommittedUpgrade(root, temporary, manifest, true);
    const second = await officialDeploy(env, state);
    const afterProvision = await officialRuntimeProvision(env, state);
    const afterMs = await assertPhase("after", env, state);
    result = {
      result: "PASS", candidate,
      historicalManifestSha256: manifest.historicalManifestHash,
      sourceManifestSha256: manifest.manifestHash,
      image: P7_IMAGE, container: target.id, systemId: database.systemId,
      beforeMigrations: 155, afterMigrations: 157,
      engine: "Prisma migrate deploy (twice)",
      runtime: "issue463_p7_runtime", runtimeProvisionedBothStages: true,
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
      if (allocation?.id) removeOwnedContainer(allocation, owner);
    } catch {
      problem = "Issue463 W20 exact owned database cleanup not verified.";
    } finally {
      try {
        if (temporary) cleanupStage(temporary, owner);
      } catch {
        problem = "Issue463 W20 exact staging cleanup not verified.";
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
  if (process.argv.length !== 3 || !["--check", "--execute"].includes(option))
    throw Error("Issue463 W20 use --check or --execute.");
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
  } else await execute(candidate, manifest);
}

main().catch((error) => {
  const safe = error instanceof Error && error.message.startsWith("Issue463") ?
    error.message : "Issue463 W20 protected preflight/runner failed.";
  console.error(safe);
  process.exitCode = 1;
});
