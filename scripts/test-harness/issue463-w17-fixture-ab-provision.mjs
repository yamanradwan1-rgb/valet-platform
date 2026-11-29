// Match the official P7/E2E prerequisite that the API PostgreSQL CI child
// hook installs implicitly before runtime:provision. The isolated A/B runner
// intentionally has no CI child hook, so it must run this step explicitly.
// Keep both commands in the single measured ShiftTestContext provision phase.
export const W17_OFFICIAL_PROVISION_STEPS = Object.freeze([
  Object.freeze({
    stage: "fixture_s04_proof_key",
    args: Object.freeze([
      "--filter", "@valet/database", "exec", "node",
      "scripts/provision-s04-proof-key.mjs",
    ]),
  }),
  Object.freeze({
    stage: "fixture_provision",
    args: Object.freeze(["--filter", "@valet/database", "runtime:provision"]),
  }),
]);

export async function provisionAbFixture({ snapshot, env, arm, index, stage, runPnpm }) {
  for (const step of W17_OFFICIAL_PROVISION_STEPS) {
    await stage(step.stage, () => {
      // The official provisioner enforces the 32-byte key and distinctness.
      // Keep missing-key errors inside the bounded S04 diagnostic stage.
      if (step.stage === "fixture_s04_proof_key" &&
          (!/^[A-Za-z0-9_-]{43}$/.test(
            env?.ANTI_ABUSE_SQL_PROOF_SECRET_B64URL ?? "",
          ) || !env?.MIGRATION_DATABASE_URL || !env?.DATABASE_URL)) {
        throw new Error("A/B S04 proof prerequisite environment is incomplete.");
      }
      return runPnpm(snapshot, step.args, env);
    }, arm, index);
  }
}
