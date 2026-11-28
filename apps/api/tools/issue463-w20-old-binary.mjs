// Dedicated old API at reviewed pre-scoped commit. No shared or production URL.
/* global fetch, AbortSignal */
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { existsSync, mkdtempSync, realpathSync, rmdirSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import process from "node:process";
import { clearTimeout, setTimeout } from "node:timers";
import { setTimeout as delay } from "node:timers/promises";
import { URL } from "node:url";
import {
  attestLegacyBinaryBaseline, legacyBinaryCommit,
} from "./issue463-w20-populated-source.mjs";

const allowedBaseEnvironment = new Set([
  "path", "pathext", "systemroot", "windir", "temp", "tmp", "home",
  "userprofile", "appdata", "localappdata", "comspec", "pnpm_home",
  "npm_config_store_dir",
]);

function git(root, args) {
  return execFileSync("git", args, { cwd: root, encoding: "utf8",
    timeout: 30000, windowsHide: true, stdio: ["ignore", "pipe", "pipe"] }).trim();
}

function stagePath(owner) {
  return mkdtempSync(join(tmpdir(), "issue463-w20-old-" +
    owner.slice(0, 12) + "-"));
}

function assertOldPath(root, path, owner, requireClean = true) {
  assert.equal(resolve(dirname(path)), resolve(tmpdir()),
    "old source must be direct system temp child");
  assert.ok(basename(path).startsWith("issue463-w20-old-" +
    owner.slice(0, 12) + "-"), "unexpected old source directory");
  assert.equal(realpathSync(path), resolve(path),
    "old source must not be redirected through symlink");
  assert.equal(git(path, ["rev-parse", "HEAD"]), legacyBinaryCommit,
    "exact pre-scoped old API revision");
  assert.equal(git(path, ["rev-parse", "--show-toplevel"]).toLowerCase(),
    resolve(path).toLowerCase(), "old source tree identity");
  if (requireClean) {
    assert.equal(git(path, ["status", "--porcelain"]), "",
      "old source must not contain tracked edits");
  }
  assert.equal(git(root, ["rev-parse", legacyBinaryCommit]), legacyBinaryCommit);
}

export function removeOldWorktree(root, path, owner) {
  assertOldPath(root, path, owner, false);
  git(root, ["worktree", "remove", "--force", path]);
  assert.equal(existsSync(path), false, "old source cleanup complete");
}

function cleanEnv() {
  return Object.fromEntries(Object.entries(process.env)
    .filter(([key]) => allowedBaseEnvironment.has(key.toLowerCase())));
}

async function ownedCommand(root, args, timeMs, state, label) {
  if (state.interrupted) throw Error("Issue463 W20 interrupted before old " + label);
  const windows = process.platform === "win32";
  const child = spawn(windows ? "cmd.exe" : "pnpm",
    windows ? ["/d", "/c", "pnpm.cmd", ...args] : args, {
      cwd: root, windowsHide: true,
      env: { ...cleanEnv(), NODE_ENV: "test", npm_config_offline: "true",
        COREPACK_ENABLE_NETWORK: "0", COREPACK_ENABLE_AUTO_PIN: "0",
        NO_COLOR: "1" },
      stdio: ["ignore", "pipe", "pipe"],
    });
  state.child = child;
  let output = "";
  const collect = (chunk) => {
    // For diagnosis only; never print stdout/stderr with potential env values.
    output = (output + chunk.toString("utf8")).slice(-1500);
  };
  child.stdout.on("data", collect);
  child.stderr.on("data", collect);
  let elapsed = false;
  const timer = setTimeout(() => { elapsed = true; state.stopChild?.(); }, timeMs);
  const stop = () => {
    if (!child.pid || child.exitCode !== null || child.signalCode !== null) return;
    if (windows) {
      try { execFileSync("taskkill", ["/PID", String(child.pid), "/T", "/F"],
        { stdio: "ignore", windowsHide: true, timeout: 5000 }); }
      catch { /* close outcome is checked */ }
    } else child.kill("SIGTERM");
  };
  state.stopChild = stop;
  const result = await new Promise((done) => {
    child.once("error", () => done(-1));
    child.once("close", (code) => done(code));
  });
  clearTimeout(timer);
  state.child = null;
  state.stopChild = null;
  if (result !== 0 || state.interrupted || elapsed) {
    const missingOffline = /ERR_PNPM_NO_OFFLINE_(?:TARBALL|META)/u.test(output);
    throw Error("Issue463 W20 old API " + label + " failed" +
      (elapsed ? " (deadline)" : missingOffline ?
        " (pinned pnpm offline cache is incomplete)" :
        " (nonzero exit; no external dependency fallback)"));
  }
  return output.trim();
}

function pinOldManifest(root, baseline) {
  for (const filename of ["pnpm-lock.yaml", "pnpm-workspace.yaml",
    "apps/api/package.json", "packages/contracts/package.json"]) {
    const exact = git(root, ["rev-parse", "HEAD:" + filename]);
    const historical = git(root, ["rev-parse", legacyBinaryCommit + ":" + filename]);
    assert.equal(historical, exact, "old API dependency lock mismatch: " + filename);
  }
  assert.equal(git(baseline, ["status", "--porcelain"]), "",
    "old worktree must remain immutable before offline install");
}

export async function prepareOldBinary(root, owner, manifest, state) {
  attestLegacyBinaryBaseline(root, manifest);
  const path = stagePath(owner);
  let attached = false;
  try {
    git(root, ["-c", "maintenance.auto=false", "worktree", "add",
      "--detach", path, legacyBinaryCommit]);
    attached = true;
    assertOldPath(root, path, owner);
    pinOldManifest(root, path);
    const pnpmVersion = await ownedCommand(path, ["--version"], 15000,
      state, "pinned pnpm version probe");
    assert.equal(pnpmVersion, "10.34.5", "old build requires pinned pnpm 10.34.5");
    await ownedCommand(path, ["--filter", "@valet/api...", "install",
      "--offline", "--frozen-lockfile"], 600000, state, "offline install");
    await ownedCommand(path, ["--filter", "@valet/contracts", "build"],
      300000, state, "contracts build");
    await ownedCommand(path, ["--filter", "@valet/api", "build"],
      300000, state, "Nest API build");
    assertOldPath(root, path, owner);
    assert.ok(existsSync(join(path, "apps/api/dist/main.js")) &&
      existsSync(join(path, "packages/contracts/dist/index.js")),
    "old binary build artifacts missing");
    return { path, close: () => removeOldWorktree(root, path, owner) };
  } catch (error) {
    if (attached) {
      try { removeOldWorktree(root, path, owner); }
      catch { throw Error("Issue463 W20 old binary cleanup not verified."); }
    } else {
      if (resolve(dirname(path)) !== resolve(tmpdir()) ||
          !basename(path).startsWith("issue463-w20-old-" +
            owner.slice(0, 12) + "-")) {
        throw Error("Issue463 W20 refuses unknown old source cleanup.");
      }
      try { rmdirSync(path); } // Only an empty, freshly generated directory.
      catch { throw Error("Issue463 W20 incomplete old source checkout cleanup."); }
    }
    throw error;
  }
}

async function freePort() {
  const socket = createServer();
  await new Promise((done, fail) => {
    socket.once("error", fail);
    socket.listen(0, "127.0.0.1", done);
  });
  const address = socket.address();
  await new Promise((done) => socket.close(done));
  if (!address || typeof address === "string" || address.port < 1025 ||
      [3001, 3002, 3003, 3311, 3312].includes(address.port))
    throw Error("Issue463 W20 unable to allocate local old API port.");
  return address.port;
}

function owners(port) {
  if (process.platform !== "win32")
    throw Error("Issue463 W20 old API PID attestation currently requires Windows.");
  const command = "Get-NetTCPConnection -State Listen -LocalPort " + port +
    " -ErrorAction SilentlyContinue | Select-Object -ExpandProperty OwningProcess; exit 0";
  return execFileSync("powershell.exe", [
    "-NoProfile", "-NonInteractive", "-Command", command,
  ], { encoding: "utf8", timeout: 8000, windowsHide: true })
    .trim().split(/\s+/u).filter(Boolean).map(Number);
}

export function oldApiEnv(approvedEnv, port, oldRoot) {
  const runtime = new URL(approvedEnv.DATABASE_URL);
  const staff = new URL(approvedEnv.STAFF_AUTH_WRITER_DATABASE_URL);
  const management = new URL(approvedEnv.MANAGEMENT_WRITER_DATABASE_URL);
  const migrator = new URL(approvedEnv.MIGRATION_DATABASE_URL);
  if (!Number.isInteger(port) || port < 1025 || port > 65535 ||
      [5432, 45432, 55416, 55568, 55673].includes(port) ||
      runtime.username !== "issue463_p7_runtime" ||
      staff.username !== "vaylet_staff_auth_writer" ||
      management.username !== "vaylet_management_writer" ||
      migrator.username !== "issue463_p7_migrator" ||
      runtime.hostname !== "127.0.0.1" ||
      runtime.host !== staff.host || runtime.host !== migrator.host ||
      runtime.host !== management.host ||
      runtime.pathname !== staff.pathname ||
      runtime.pathname !== migrator.pathname ||
      runtime.pathname !== management.pathname ||
      [runtime, staff, management, migrator].some((value) =>
        value.protocol !== "postgresql:" || value.search || value.hash ||
        !value.password) ||
      new Set([runtime.password, staff.password,
        management.password, migrator.password]).size !== 4)
    throw Error("Issue463 W20 old API credentials are not distinct/isolated.");
  return {
    ...cleanEnv(), NODE_ENV: "test", PORT: String(port),
    ISSUE300_R2_LOCAL_API_ONLY: "1",
    DATABASE_URL: approvedEnv.DATABASE_URL,
    STAFF_AUTH_WRITER_DATABASE_URL: approvedEnv.STAFF_AUTH_WRITER_DATABASE_URL,
    MANAGEMENT_WRITER_DATABASE_URL: approvedEnv.MANAGEMENT_WRITER_DATABASE_URL,
    ANTI_ABUSE_HMAC_SECRET_B64URL: approvedEnv.ANTI_ABUSE_HMAC_SECRET_B64URL,
    ANTI_ABUSE_SQL_PROOF_SECRET_B64URL: approvedEnv.ANTI_ABUSE_SQL_PROOF_SECRET_B64URL,
    ANTI_ABUSE_TRUSTED_PROXY_CIDRS: "",
    MFA_PROTECTED_WRITER_ENABLED: "false",
    GUEST_T3_RATE_POLICY: "ACTIVE",
    // Pinned b02 main.ts validates every Staff Push setting before Nest
    // bootstrap. Exact acceptedV1 fixture, with both outbound behaviors OFF.
    STAFF_PUSH_RETRIEVAL_CREATION_ENABLED: "false",
    STAFF_PUSH_WORKER_SENDING_ENABLED: "false",
    STAFF_PUSH_ACTIVE_REGISTRATION_STALE_DAYS: "30",
    STAFF_PUSH_CLEANUP_INTERVAL_HOURS: "24",
    STAFF_PUSH_RETRIEVAL_INTENT_TTL_SECONDS: "300",
    STAFF_PUSH_RETRIEVAL_MAX_ATTEMPTS: "4",
    STAFF_PUSH_RETRIEVAL_POLICY_VERSION: "1",
    STAFF_PUSH_INTENT_DELIVERY_RETENTION_DAYS: "7",
    STAFF_PUSH_LEASE_DURATION_SECONDS: "30",
    STAFF_PUSH_PROVIDER_CALL_TIMEOUT_SECONDS: "10",
    STAFF_PUSH_RETRY_CAP_SECONDS: "60",
    STAFF_PUSH_RETRY_MINIMUM_SECONDS: "10",
    STAFF_PUSH_TERMINAL_REGISTRATION_RETENTION_DAYS: "30",
    DOTENV_CONFIG_PATH: join(oldRoot,
      "apps/api/tools/.issue463-w20-never-read-external-env"),
    NEXT_TELEMETRY_DISABLED: "1",
  };
}

export async function startOldApi(baseline, env, state) {
  const port = await freePort();
  if (owners(port).length !== 0)
    throw Error("Issue463 W20 old API port already occupied.");
  const child = spawn(process.execPath, [join(baseline.path, "apps/api/dist/main.js")], {
    cwd: join(baseline.path, "apps/api"),
    env: oldApiEnv(env, port, baseline.path), windowsHide: true,
    stdio: ["ignore", "ignore", "ignore"],
  });
  let spawnFailed = false;
  child.once("error", () => { spawnFailed = true; });
  const origin = "http://127.0.0.1:" + port;
  const stopNow = () => {
    if (child.pid && child.exitCode === null && child.signalCode === null) {
      child.kill("SIGTERM");
    }
  };
  state.stopOldApi = stopNow;
  async function checkLive() {
    assert.ok(child.pid && child.exitCode === null && child.signalCode === null,
      "old API source child still running");
    assert.deepEqual(owners(port), [child.pid],
      "old API loopback listener belongs to exact child PID");
    for (const endpoint of ["/health/live", "/health/ready"]) {
      const response = await fetch(origin + endpoint, {
        redirect: "manual", signal: AbortSignal.timeout(4000),
      });
      assert.equal(response.status, 200, "real old API readiness " + endpoint);
    }
    return child.pid;
  }
  async function close() {
    stopNow();
    for (let i = 0; i < 30; i++) {
      if (child.exitCode !== null || child.signalCode !== null) break;
      await delay(150);
    }
    if (child.pid && child.exitCode === null && child.signalCode === null) {
      try { execFileSync("taskkill", ["/PID", String(child.pid), "/T", "/F"],
        { stdio: "ignore", timeout: 5000, windowsHide: true }); }
      catch { /* verify below */ }
    }
    for (let i = 0; i < 20; i++) {
      if (owners(port).length === 0) break;
      await delay(150);
    }
    assert.equal(owners(port).length, 0,
      "old API owned listener cleanup must be verified");
    assert.ok(spawnFailed || child.exitCode !== null || child.signalCode !== null,
      "old API process exit must be observed");
    state.stopOldApi = null;
  }
  try {
    let ready = false;
    for (let attempt = 0; attempt < 90; attempt++) {
      if (state.interrupted) break;
      if (spawnFailed || child.exitCode !== null || child.signalCode !== null) break;
      if (owners(port).length === 1 && owners(port)[0] === child.pid) {
        try { await checkLive(); ready = true; break; }
        catch { /* boot may still be warming */ }
      }
      await delay(250);
    }
    if (!ready) throw Error("Issue463 W20 old Nest API failed actual loopback readiness.");
    return { origin, pid: child.pid, checkLive, stopNow, close };
  } catch (error) {
    await close();
    throw error;
  }
}
