// W20 subprocess supervision: report ONLY allowlisted structural failure facts.
import { execFileSync, spawn } from "node:child_process";
import { join } from "node:path";
import process from "node:process";
import { setTimeout, clearTimeout } from "node:timers";

export function runtimeFailureMetadata(raw) {
  const types = [
    ["S04_KEY_MISSING", /S04 proof key is not provisioned/u],
    ["S04_MIGRATION_MISSING", /S04 protected quota migration is required/u],
    ["OPTION_C_PHASE", /Option C PROTECTED: ordinary runtime/u],
    ["VAP1_PHASE", /VAP1 protected\/drained phase/u],
    ["STAFF_SESSION_LOCK_ACL", /Staff session lock .*unsafe|Staff session lock .*failed/u],
    ["RUNTIME_ROLE_ACL", /Runtime database role .*unsafe|Runtime database role .*privileges/u],
    ["GUEST_RATING_ACL", /Runtime Guest Rating .*unsafe/u],
    ["MANAGEMENT_ROLE_ACL", /Management writer .*unsafe|Management writer .*failed/u],
    ["MFA_ACL", /MFA .*unsafe|MFA .*privilege/u],
    ["PG_MISSING_OBJECT", /(?:relation|function) .* does not exist/u],
  ];
  const type = types.find(([, pattern]) => pattern.test(raw))?.[0] ?? "UNCLASSIFIED";
  const sqlState = raw.match(/\bcode:\s*['"]([A-Z0-9]{5})['"]/u)?.[1] ?? null;
  const source = raw.match(/\b([a-z][a-z0-9-]{1,80}\.mjs):(\d{1,4}):\d{1,4}/u);
  return { cause: type, sqlState,
    module: source ? source[1] + ":" + source[2] : null };
}

export async function runW20Process(root, label, argv, env, state, timeoutMs,
  diagnose = false) {
  if (state.interrupted) throw Error("Issue463 W20 interrupted before " + label);
  const started = Date.now();
  return new Promise((done, fail) => {
    const child = spawn(argv[0], argv.slice(1), {
      cwd: join(root, "packages/database"), env, windowsHide: true,
      stdio: ["ignore", "pipe", "pipe"],
    });
    state.child = child;
    let stdout = "";
    let stderr = "";
    child.stdout?.on("data", (part) => {
      stdout = (stdout + part.toString("utf8")).slice(-4000);
    });
    child.stderr?.on("data", (part) => {
      if (diagnose) stderr = (stderr + part.toString("utf8")).slice(-12000);
    });
    let settled = false;
    const stop = () => {
      if (!child.pid || child.exitCode !== null || child.signalCode !== null) return;
      if (process.platform === "win32") {
        try {
          execFileSync("taskkill", ["/PID", String(child.pid), "/T", "/F"], {
            timeout: 5000, stdio: "ignore", windowsHide: true,
          });
        } catch { /* close event determines the actual result */ }
      } else child.kill("SIGTERM");
    };
    state.stopChild = stop;
    const deadline = setTimeout(() => { state.interrupted = true; stop(); }, timeoutMs);
    const finish = (failure) => {
      if (settled) return;
      settled = true;
      clearTimeout(deadline);
      state.child = null;
      state.stopChild = null;
      if (failure) fail(failure);
      else done({ stdout, durationMs: Date.now() - started });
    };
    child.once("error", () => finish(
      Error("Issue463 W20 failed to launch " + label)));
    child.once("close", (code) => {
      if (code === 0 && !state.interrupted) return finish(null);
      const metadata = diagnose ? runtimeFailureMetadata(stderr) : null;
      finish(Error("Issue463 W20 " + label + " failed with exit " + code +
        (metadata ? " " + JSON.stringify(metadata) : "")));
    });
  });
}
