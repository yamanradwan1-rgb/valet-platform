// Static archive/junction/pnpm inspection. NEVER starts Docker or PostgreSQL.
import { randomBytes } from "node:crypto";
import { createRequire } from "node:module";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { abContext, abFailure, abReceipt } from "./issue463-w17-fixture-ab-diagnostics.mjs";
import { attestFixtureSources, W17_AB_SOURCES } from "./issue463-w17-fixture-ab-plan.mjs";
import { materializeSnapshot } from "./issue463-w17-fixture-ab-snapshots.mjs";
import { execute } from "./issue463-w9-proof-process.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
let active = abContext("source_preflight");
async function stage(name, action, arm = null) {
  active = abContext(name, arm);
  try { return await action(); }
  catch (error) { throw abFailure(error, active); }
}

async function run(argv, options = {}) {
  const result = await execute(argv, {
    ...options, timeoutMs: 120000, maxBytes: 64000,
  });
  if (result.code !== 0 || result.timedOut || result.truncated) {
    const error = new Error("Static source probe child failure");
    error.code = result.timedOut ? "AB_CHILD_TIMEOUT" :
      result.truncated ? "AB_CHILD_OUTPUT_LIMIT" : "AB_CHILD_EXIT";
    error.exitCode = result.code;
    throw error;
  }
}

async function main() {
  const sources = await stage("source_preflight", () => attestFixtureSources(root));
  let scratch, failure = null;
  const verified = [];
  const cleanup = { container: "NOT_ALLOCATED", scratch: "NOT_CREATED" };
  try {
    scratch = await stage("snapshot_extract", () => {
      const parent = join(root, "tmp");
      mkdirSync(parent, { recursive: true });
      return mkdtempSync(join(parent, "issue463-w17-source-probe-" +
        randomBytes(3).toString("hex") + "-"));
    });
    for (const arm of Object.keys(W17_AB_SOURCES)) {
      const snapshot = await materializeSnapshot({
        root, scratch, arm, stage, run,
      });
      await stage("snapshot_dependencies", async () => {
        const packageRoot = join(snapshot.snapshot, "packages/database");
        const resolver = createRequire(join(packageRoot, "package.json"));
        for (const dependency of ["pg", "prisma/package.json", "prisma/config"]) {
          resolver.resolve(dependency);
        }
        const env = Object.fromEntries(Object.entries(process.env).filter(
          ([name]) => [
            "path", "pathext", "systemroot", "windir",
            "temp", "tmp", "appdata", "localappdata", "pnpm_home",
          ].includes(name.toLowerCase()),
        ));
        env.NODE_ENV = "test";
        env.DOTENV_CONFIG_PATH = join(snapshot.snapshot, ".w17-no-env");
        const args = ["--filter", "@valet/database", "exec",
          "node", "--check", "scripts/run-migrate-deploy.mjs"];
        await run(process.platform === "win32"
          ? ["cmd.exe", "/d", "/c", "pnpm.cmd", ...args] : ["pnpm", ...args],
        { cwd: snapshot.snapshot, env });
        const provisionArgs = args.slice(0,-1).concat(
          "scripts/provision-runtime-role.mjs");
        await run(process.platform === "win32"
          ? ["cmd.exe", "/d", "/c", "pnpm.cmd", ...provisionArgs]
          : ["pnpm", ...provisionArgs],
        { cwd: snapshot.snapshot, env });
      }, arm);
      verified.push({ arm, migrationCount: snapshot.inventory.size,
        pnpmSourceCheck: "PASS" });
    }
  } catch (error) {
    failure = abFailure(error, active);
  } finally {
    try {
      if (scratch) await stage("scratch_cleanup", () =>
        rmSync(scratch, { recursive: true, force: true }));
      cleanup.scratch = scratch ? "VERIFIED" : "NOT_CREATED";
    } catch (error) {
      cleanup.scratch = "UNVERIFIED";
      failure ??= abFailure(error, active);
    }
  }
  if (failure) {
    console.error("W17_AB_SOURCE_PROBE_FAILURE " +
      JSON.stringify(abReceipt(failure, cleanup)));
    process.exitCode = 1;
    return;
  }
  console.log("W17_AB_SOURCE_PROBE " + JSON.stringify({
    result: "PASS", sources, verified,
    cleanup, databaseExecuted: false, dockerExecuted: false,
  }));
}

await main().catch((error) => {
  console.error("W17_AB_SOURCE_PROBE_FAILURE " + JSON.stringify(abReceipt(
    abFailure(error, active),
    { container: "NOT_ALLOCATED", scratch: "UNVERIFIED" },
  )));
  process.exitCode = 1;
});
