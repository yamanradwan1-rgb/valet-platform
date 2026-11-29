import assert from "node:assert/strict";
import test from "node:test";
import {
  provisionAbFixture, W17_OFFICIAL_PROVISION_STEPS,
} from "./issue463-w17-fixture-ab-provision.mjs";
import {
  abContext, abFailure, AbStageFailure, W17_AB_STAGES,
} from "./issue463-w17-fixture-ab-diagnostics.mjs";

const fixtureEnvironment = () => ({
  NODE_ENV: "test",
  MIGRATION_DATABASE_URL: "opaque-test-migration-url",
  DATABASE_URL: "opaque-test-runtime-url",
  ANTI_ABUSE_SQL_PROOF_SECRET_B64URL: Buffer.alloc(32, 7).toString("base64url"),
});

const stage = async (name, action, arm, index) => {
  try { return await action(); }
  catch (error) { throw abFailure(error, abContext(name, arm, index)); }
};

test("official key provisioning is first and inside the same A/B provision phase", async () => {
  const expected = [
    ["fixture_s04_proof_key", [
      "--filter", "@valet/database", "exec", "node",
      "scripts/provision-s04-proof-key.mjs",
    ]],
    ["fixture_provision", [
      "--filter", "@valet/database", "runtime:provision",
    ]],
  ];
  assert.deepEqual(W17_OFFICIAL_PROVISION_STEPS.map((s) => [s.stage, [...s.args]]),
    expected);
  assert.ok(W17_AB_STAGES.includes("fixture_s04_proof_key"));
  for (const arm of ["baseline155", "current157"]) {
    const calls = [];
    const env = fixtureEnvironment();
    await provisionAbFixture({
      snapshot: "isolated-fixture-snapshot", env, arm, index: 2,
      stage: async (name, action, selectedArm, index) => {
        assert.equal(selectedArm, arm);
        assert.equal(index, 2);
        calls.push(["stage", name]);
        return action();
      },
      runPnpm: async (snapshot, args, actualEnv) => {
        assert.equal(snapshot, "isolated-fixture-snapshot");
        assert.equal(actualEnv, env);
        calls.push(["child", [...args]]);
      },
    });
    assert.deepEqual(calls, [
      ["stage", "fixture_s04_proof_key"],
      ["child", expected[0][1]],
      ["stage", "fixture_provision"],
      ["child", expected[1][1]],
    ]);
  }
});

test("missing proof key fails in bounded prerequisite stage without running runtime", async () => {
  const calls = [];
  const env = fixtureEnvironment();
  delete env.ANTI_ABUSE_SQL_PROOF_SECRET_B64URL;
  await assert.rejects(provisionAbFixture({
    snapshot: "test", env, arm: "baseline155", index: 1,
    stage,
    runPnpm: async () => { calls.push("child"); },
  }), (error) =>
    error instanceof AbStageFailure &&
    error.context.stage === "fixture_s04_proof_key" &&
    error.context.arm === "baseline155" &&
    error.context.index === 1 &&
    error.code === "INVARIANT");
  assert.deepEqual(calls, []);
});

test("official proof-key command failure never falls through to runtime provisioning", async () => {
  const calls = [];
  await assert.rejects(provisionAbFixture({
    snapshot: "test", env: fixtureEnvironment(),
    arm: "current157", index: 4, stage,
    runPnpm: async (_snapshot, args) => {
      calls.push([...args]);
      const error = new Error("synthetic command failure");
      error.code = "AB_CHILD_EXIT";
      error.exitCode = 1;
      throw error;
    },
  }), (error) =>
    error instanceof AbStageFailure &&
    error.context.stage === "fixture_s04_proof_key" &&
    error.context.arm === "current157" &&
    error.context.index === 4 &&
    error.code === "CHILD_EXIT" && error.exitCode === 1);
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0], W17_OFFICIAL_PROVISION_STEPS[0].args);
});
