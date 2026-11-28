import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";

import { approvedApiSourceTests, assertRegisteredApiSourceTests, classifyPackageTests, discoverTests } from "./test-classification.mjs";
import {
  ISSUE215_PROJECT,
  issue215PostgresFiles,
} from "./issue215-test-manifest.mjs";

function discoveredNames(rootDir) {
  return discoverTests(rootDir).map((file) =>
    relative(rootDir, file).replaceAll("\\", "/"),
  );
}

function assertExactUniqueOwners(ownership, discovered) {
  const assigned = Object.values(ownership).flat();
  assert.equal(
    new Set(assigned).size,
    assigned.length,
    "a test must have one owner",
  );
  assert.deepEqual([...assigned].sort(), [...discovered].sort());
}

test("all discovered API and database tests have one exact, reviewed owner", () => {
  const repositoryRoot = fileURLToPath(new URL("../../", import.meta.url));
  const apiRoot = join(repositoryRoot, "apps", "api", "test");
  const apiSourceRoot = join(repositoryRoot, "apps", "api", "src");
  const databaseRoot = join(repositoryRoot, "packages", "database", "src");
  const api = classifyPackageTests({ packageKind: "api", rootDir: apiRoot });
  const database = classifyPackageTests({
    packageKind: "database",
    rootDir: databaseRoot,
  });

  assertExactUniqueOwners(api, [
    ...discoveredNames(apiRoot),
    ...discoveredNames(apiSourceRoot).map((file) => `src/${file}`),
  ]);
  assertExactUniqueOwners(database, discoveredNames(databaseRoot));

  assert.deepEqual(
    new Set(Object.keys(database)),
    new Set([
      "database-non-postgres",
      "database-postgres-direct",
      "database-postgres-provision",
      ISSUE215_PROJECT,
    ]),
  );
  assert.ok(
    database["database-non-postgres"].includes(
      "issue304-migration-source-appendix.test.ts",
    ),
  );
  assert.ok(
    database["database-postgres-direct"].includes(
      "issue309-photo-scope-migration.integration.test.ts",
    ),
  );
  assert.ok(
    database["database-postgres-direct"].includes(
      "issue363-mfa-owner-deletion.integration.test.ts",
    ),
  );
  assert.ok(
    database["database-postgres-provision"].includes(
      "rating-analytics-runtime-role.integration.test.ts",
    ),
  );
  assert.ok(
    database["database-postgres-provision"].includes(
      "visit-contact-runtime-role.integration.test.ts",
    ),
  );
  assert.deepEqual(database[ISSUE215_PROJECT], issue215PostgresFiles);
  assert.ok(api["api-non-postgres"].includes("postgres.test.ts"));
  assert.ok(
    api["api-non-postgres"].includes("shift-test-context-names.test.ts"),
  );
  // The optional protected-writer contention fixture must not move ordinary
  // Presence server tests into the bounded Race lane by transitive import.
  assert.ok(api["api-postgres-standard"].includes("shift-presence-management.integration.test.ts"));
  assert.ok(api["api-postgres-race"].includes("shift-presence-current-authority-races.integration.test.ts"));
  assert.ok(api["api-postgres-race"].includes("shift-presence-zone-create-recovery.integration.test.ts"));
  assert.ok(
    Object.entries(api)
      .filter(([project]) => project.includes("postgres"))
      .flatMap(([, files]) => files)
      .includes("provision-staff.integration.test.ts"),
  );
});

test("adding ordinary database suites changes discovery, not fixed lane-count expectations", () => {
  const root = mkdtempSync(join(tmpdir(), "vaylet-ownership-growth-"));
  try {
    writeFileSync(
      join(root, "original-direct.integration.test.ts"),
      'import { Client } from "pg";\nnew Client();\n',
    );
    writeFileSync(
      join(root, "original-pure.test.ts"),
      "export const pure = true;\n",
    );
    const before = classifyPackageTests({
      packageKind: "database",
      rootDir: root,
    });
    assertExactUniqueOwners(before, discoveredNames(root));

    writeFileSync(
      join(root, "added-direct.integration.test.ts"),
      'import { Pool } from "pg";\nnew Pool();\n',
    );
    writeFileSync(
      join(root, "added-provision.integration.test.ts"),
      'import { Client } from "pg";\nimport "node:child_process";\nnew Client();\n',
    );
    writeFileSync(
      join(root, "added-pure.test.ts"),
      "export const pure = true;\n",
    );
    const after = classifyPackageTests({
      packageKind: "database",
      rootDir: root,
    });
    assertExactUniqueOwners(after, discoveredNames(root));
    assert.deepEqual(
      after["database-postgres-direct"],
      [
        ...before["database-postgres-direct"],
        "added-direct.integration.test.ts",
      ].sort(),
    );
    assert.deepEqual(after["database-postgres-provision"], [
      "added-provision.integration.test.ts",
    ]);
    assert.deepEqual(
      after["database-non-postgres"],
      [...before["database-non-postgres"], "added-pure.test.ts"].sort(),
    );
    assert.equal(after[ISSUE215_PROJECT], undefined);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

const apiRoot = fileURLToPath(new URL("../../apps/api/", import.meta.url));
const sourceRoot = join(apiRoot, "src");

test("three source-adjacent tracking suites belong to exactly one non-PostgreSQL project", () => {
  const owned = classifyPackageTests({ packageKind: "api", rootDir: join(apiRoot, "test") });
  const expected = approvedApiSourceTests.map((file) => `src/${file}`).sort();
  const actual = Object.values(owned).flat().filter((file) => file.startsWith("src/")).sort();
  assert.deepEqual(actual, expected);
  assert.deepEqual(owned["api-non-postgres"].filter((file) => file.startsWith("src/")).sort(), expected);
  for (const [project, files] of Object.entries(owned)) {
    if (project === "api-non-postgres") continue;
    assert.equal(files.some((file) => file.startsWith("src/")), false, project);
  }
  assert.equal(discoverTests(sourceRoot).length, 3);
});

test("future source-adjacent tests fail ownership verification until registered", () => {
  const known = approvedApiSourceTests.map((file) => join(sourceRoot, file));
  assert.throws(
    () => assertRegisteredApiSourceTests(
      [...known, join(sourceRoot, "modules", "tracking", "future-tracker.test.ts")],
      sourceRoot,
    ),
    /Unowned API source-adjacent test src\/modules\/tracking\/future-tracker\.test\.ts/,
  );
  assert.throws(
    () => assertRegisteredApiSourceTests(known.slice(1), sourceRoot),
    /Registered API source-adjacent test missing from discovery/,
  );
});

test("Issue319 private PostgreSQL tests are not collected as ordinary CI tests", () => {
  const rootDir = fileURLToPath(new URL("../../apps/api/test/", import.meta.url));
  const owner = classifyPackageTests({ packageKind: "api", rootDir });
  const expected = discoverTests(rootDir)
    .map((file) => file.replaceAll("\\", "/").split("/").at(-1))
    .filter((file) => /^dashboard-issue319-[^/]+\.integration\.test\.ts$/.test(file))
    .sort();
  assert.ok(expected.length > 0, "private cluster suites must remain discoverable");
  assert.deepEqual(owner["api-postgres-issue319-private"], expected);
  for (const [project, files] of Object.entries(owner)) {
    if (project === "api-postgres-issue319-private") continue;
    assert.equal(files.some((file) => expected.includes(file)), false, project);
  }
});

test("Issue333 private PostgreSQL races never join default CI projects", () => {
  const root = mkdtempSync(join(tmpdir(), "vaylet-issue333-classifier-"));
  try {
    for (const name of [
      "dashboard-issue333-live-map.integration.test.ts",
      "dashboard-issue333-scope-races.integration.test.ts",
      "dashboard-issue333-scope-rollback.integration.test.ts",
      "dashboard-issue333-harness.integration.test.ts",
      "issue333-w4-visit-contacts.integration.test.ts",
      "ordinary.integration.test.ts",
    ]) {
      writeFileSync(join(root, name), "export const marker = 1;\n");
    }
    const projects = classifyPackageTests({
      packageKind: "api",
      rootDir: root,
    });
    assert.deepEqual(projects["api-postgres-issue333-private"], [
      "dashboard-issue333-harness.integration.test.ts",
      "dashboard-issue333-live-map.integration.test.ts",
      "dashboard-issue333-scope-races.integration.test.ts",
      "dashboard-issue333-scope-rollback.integration.test.ts",
    ]);
    assert.deepEqual(projects["api-postgres-issue333-w4-private"], [
      "issue333-w4-visit-contacts.integration.test.ts",
    ]);
    assert.deepEqual(projects["api-non-postgres"], [
      "ordinary.integration.test.ts",
    ]);
    assert.equal(Object.values(projects).flat().length, 6);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("ordinary CI Vitest projects exclude all Issue333 private cases", async () => {
  const previousCi = process.env.CI;
  process.env.CI = "true";
  try {
    const { default: config } =
      await import("../../apps/api/vitest.config.mjs");
    const projects = config.test.projects;
    const names = projects.map((project) => project.test.name);
    const files = projects.flatMap((project) => project.test.include);
    assert.equal(
      names.some((name) => name.includes("issue333")),
      false,
    );
    assert.equal(
      files.some((file) => /issue333/i.test(file)),
      false,
    );
    assert.equal(names.includes("api-postgres-issue319-private"), false);
  } finally {
    if (previousCi === undefined) delete process.env.CI;
    else process.env.CI = previousCi;
  }
});
