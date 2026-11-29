import assert from "node:assert/strict";
import test from "node:test";
import {
  abContext, abFailure, abReceipt, AbStageFailure, W17_AB_STAGES,
} from "./issue463-w17-fixture-ab-diagnostics.mjs";

test("every A/B phase and its arm/index has a constrained diagnostic identity", () => {
  assert.ok(W17_AB_STAGES.includes("fixture_migrate"));
  assert.deepEqual(abContext("fixture_migrate", "baseline155", 5), {
    stage: "fixture_migrate", arm: "baseline155", index: 5,
  });
  assert.throws(() => abContext("DROP_DATABASE", "baseline155", 1));
  assert.throws(() => abContext("fixture_migrate", "secret-arm", 1));
  assert.throws(() => abContext("fixture_migrate", "current157", 9));
});

test("unknown secret-bearing errors cannot appear in a structural receipt", () => {
  const credential = "postgresql://secret:password@127.0.0.1:9999/prod";
  const raw = new Error("Failed: " + credential);
  raw.stdout = credential;
  raw.stderr = credential;
  raw.cause = { password: credential };
  const failure = abFailure(raw,
    abContext("fixture_provision", "current157", 8));
  const serialized = JSON.stringify(abReceipt(failure, {
    container: "VERIFIED", scratch: "VERIFIED",
  }, [{ arm: "current157", index: 7, migrations: 157, raw: credential }]));
  assert.ok(!serialized.includes(credential));
  assert.deepEqual(JSON.parse(serialized), {
    result: "FAIL", stage: "fixture_provision", arm: "current157",
    index: 8, code: "INVARIANT", exitCode: null,
    cleanup: { container: "VERIFIED", scratch: "VERIFIED" },
    completed: [{ arm: "current157", index: 7, migrations: 157 }],
  });
});

test("child exit, timeout, SQLSTATE and OS error codes are explicitly bounded", () => {
  const stage = abContext("fixture_migrate", "baseline155", 1);
  const child = abFailure({
    code: "AB_CHILD_EXIT", exitCode: 12, message: "sensitive",
  }, stage);
  assert.equal(child.code, "CHILD_EXIT");
  assert.equal(child.exitCode, 12);
  assert.equal(abFailure({ code: "AB_CHILD_TIMEOUT" }, stage).code, "CHILD_TIMEOUT");
  assert.equal(abFailure({ code: "EACCES", message: "secret" }, stage).code,
    "OS_EACCES");
  assert.equal(abFailure({ code: "23505" }, stage).code, "SQLSTATE_23505");
  assert.equal(abFailure({ code: "UNKNOWN_SUPER_SECRET" }, stage).code, "INVARIANT");
  assert.equal(abFailure({ code: "AB_CHILD_EXIT", exitCode: 999 }, stage).exitCode, null);
  assert.equal(abFailure(child, abContext("container_cleanup")), child);
  assert.ok(child instanceof AbStageFailure);
});

test("failure receipt includes partial numeric pairs but never a PASS verdict", () => {
  const completed = Array.from({ length: 6 }, (_, i) => ({
    index: i + 1, pair: Math.floor(i / 2) + 1,
    arm: i % 2 ? "current157" : "baseline155",
    migrations: i % 2 ? 157 : 155,
    ms: { create: 10, migrate: 3000 + i, provision: 1200, teardown: 40 },
    secret: "postgresql://secret:pass@host/db",
  }));
  const receipt = abReceipt(
    abFailure({ code: "42501" },
      abContext("fixture_teardown_drop_db", "baseline155", 7)),
    { container: "VERIFIED", scratch: "VERIFIED" }, completed,
  );
  assert.equal(receipt.result, "FAIL");
  assert.equal(receipt.stage, "fixture_teardown_drop_db");
  assert.equal(receipt.code, "SQLSTATE_42501");
  assert.equal(receipt.partialTimings.classification, "PARTIAL_NOT_PASS");
  assert.equal(receipt.partialTimings.acceptanceEligible, false);
  assert.equal(receipt.partialTimings.measuredPairs, 3);
  assert.equal(receipt.partialTimings.completedPairTimings.length, 6);
  assert.ok(!JSON.stringify(receipt).includes("postgresql://"));
});
