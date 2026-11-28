import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";

import { classifyPackageTests } from "./test-classification.mjs";
import { postgresProfileForProject } from "./resource-budget.mjs";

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
