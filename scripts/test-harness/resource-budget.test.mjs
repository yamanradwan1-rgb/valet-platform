import assert from "node:assert/strict";
import test from "node:test";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { classifyPackageTests } from "./test-classification.mjs";

import { classifyHarnessFailure } from "./command-runner.mjs";
import {
  assertPostgresBudget,
  postgresProfile,
  postgresProfileForProject,
  supportedWorkerCount,
} from "./resource-budget.mjs";

const localCluster = {
  maxConnections: 100,
  nonTestAllowance: 20,
  reservedConnections: 0,
  superuserReservedConnections: 3,
};

test("race profile admits exactly two safe local file workers", () => {
  const profile = postgresProfile("api-race");
  assert.equal(profile.poolCount, 6);
  assert.equal(profile.poolMax, 6);
  assert.equal(profile.poolConnectionBudget, 24);
  assert.equal(profile.connectionEnvelope, 38);
  assert.equal(supportedWorkerCount({ ...localCluster, profile }), 2);
  assert.equal(profile.fileWorkers, 2);
  assert.deepEqual(
    assertPostgresBudget({ ...localCluster, profile, workers: 2 }),
    {
      admittedConnections: 76,
      availableForTests: 77,
      headroom: 1,
      maxConnections: 100,
      nonTestAllowance: 20,
      reservedConnections: 0,
      reservedSlots: 3,
      superuserReservedConnections: 3,
      workers: 2,
    },
  );
  assert.throws(
    () => assertPostgresBudget({ ...localCluster, profile, workers: 3 }),
    /budget exceeded.*available=77, admitted=114/i,
  );
});

test("long API projects use one file worker after repeated native fork crashes", () => {
  assert.equal(postgresProfile("api-standard").fileWorkers, 1);
  assert.equal(postgresProfile("api-issue215").fileWorkers, 1);
  assert.equal(postgresProfile("database-direct").fileWorkers, 2);
  assert.equal(postgresProfile("database-provision").fileWorkers, 2);
});

test("profiles include pool, direct client, and subprocess envelopes", () => {
  assert.deepEqual(
    Object.fromEntries(
      [
        "api-standard",
        "api-race",
        "api-issue215",
        "database-direct",
        "database-provision",
      ].map((name) => [name, postgresProfile(name).connectionEnvelope]),
    ),
    {
      "api-standard": 36,
      "api-race": 38,
      "api-issue215": 50,
      "database-direct": 11,
      "database-provision": 21,
    },
  );
});

test("failure diagnostics separate resource and execution classes", () => {
  assert.equal(
    classifyHarnessFailure("remaining connection slots are reserved"),
    "postgres-connection-pressure",
  );
  assert.equal(
    classifyHarnessFailure("FATAL ERROR: JavaScript heap out of memory"),
    "memory-pressure",
  );
  assert.equal(
    classifyHarnessFailure("worker 2 exited unexpectedly"),
    "worker-process-failure",
  );
  assert.equal(
    classifyHarnessFailure("prisma migrate deploy failed"),
    "migration-failure",
  );
  assert.equal(
    classifyHarnessFailure("AssertionError: expected 1 to be 2"),
    "test-failure",
  );
});

const fixture = "guest-t4-mutation-retry.integration.test.ts";

test("Guest T4's three simultaneous pools use the bounded single-worker standard project", () => {
  const apiRoot = fileURLToPath(new URL("../../apps/api/test/", import.meta.url));
  const actual = classifyPackageTests({ packageKind: "api", rootDir: apiRoot });
  assert.ok(actual["api-postgres-standard"].includes(fixture));
  assert.equal(actual["api-postgres-race"]?.includes(fixture) ?? false, false);
  assert.equal(postgresProfileForProject("api-postgres-standard").poolCount, 6);
  assert.equal(postgresProfileForProject("api-postgres-standard").fileWorkers, 1);
});

test("exact-name single-worker ownership requires real DB signal and does not widen to lookalikes", () => {
  const root = mkdtempSync(join(tmpdir(), "vaylet-guest-t4-ownership-"));
  try {
    writeFileSync(join(root, fixture), "export const testFixture = true;\n");
    assert.deepEqual(classifyPackageTests({ packageKind: "api", rootDir: root }), {
      "api-non-postgres": [fixture],
    });
    writeFileSync(join(root, fixture), "createRuntimePostgresPool('test'); // concurrency\n");
    writeFileSync(join(root, "guest-t4-mutation-retry-extra.integration.test.ts"),
      "createRuntimePostgresPool('test'); // concurrency\n");
    mkdirSync(join(root, "nested"));
    writeFileSync(join(root, "nested", fixture), "createRuntimePostgresPool('test'); // concurrency\n");
    const actual = classifyPackageTests({ packageKind: "api", rootDir: root });
    assert.deepEqual(actual["api-postgres-standard"], [fixture]);
    assert.deepEqual(actual["api-postgres-race"], [
      "guest-t4-mutation-retry-extra.integration.test.ts",
      `nested/${fixture}`,
    ]);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
