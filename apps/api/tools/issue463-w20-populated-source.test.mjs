import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import {
  assertStagedUpgrade, attestLegacyBinaryBaseline, committedBlob,
  committedUpgradeManifest, legacyBinaryCommit, stageCommittedUpgrade,
  upgradeMigrations,
} from "./issue463-w20-populated-source.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
const sha = (buffer) => createHash("sha256").update(buffer).digest("hex");

test("W20 stages exact committed 155 then 157 migrations without changing source", () => {
  const manifest = committedUpgradeManifest(root);
  assert.equal(manifest.history.length, 155);
  assert.equal(manifest.migrations.length, 157);
  assert.deepEqual(manifest.migrations.slice(-2), upgradeMigrations);
  const prefix = randomBytes(4).toString("hex");
  const stage = mkdtempSync(join(tmpdir(), "issue463-w20-static-" + prefix + "-"));
  try {
    assert.deepEqual(stageCommittedUpgrade(root, stage, manifest), {
      count: 155, manifestHash: manifest.manifestHash,
    });
    assertStagedUpgrade(stage, manifest, false);
    const historical = manifest.history[0];
    const committedPath =
      "packages/database/prisma/migrations/" + historical + "/migration.sql";
    const stagedPath = join(stage, "prisma", "migrations", historical, "migration.sql");
    assert.equal(sha(readFileSync(stagedPath)), sha(committedBlob(root, committedPath)));
    writeFileSync(stagedPath, "tampered scratch SQL");
    assert.throws(() => assertStagedUpgrade(stage, manifest, false),
      /staged migration checksum/);
    writeFileSync(stagedPath, committedBlob(root, committedPath));
    assert.deepEqual(stageCommittedUpgrade(root, stage, manifest, true), {
      count: 157, manifestHash: manifest.manifestHash,
    });
    assertStagedUpgrade(stage, manifest, true);
    assert.throws(() => stageCommittedUpgrade(root, stage, manifest, true),
      /exact staged migration directories/);
  } finally {
    rmSync(stage, { recursive: true, force: true });
  }
});

test("W20 refuses arbitrary worktree files as committed migration sources", () => {
  assert.throws(() => committedBlob(root, "../../secret"), /unexpected/);
  assert.throws(() => committedBlob(root, "packages/database/prisma/../../foo"),
    /unexpected/);
});

test("W20 pins feasible exact 155 old API binary with strict 2arg contract", () => {
  const manifest = committedUpgradeManifest(root);
  assert.equal(attestLegacyBinaryBaseline(root, manifest), legacyBinaryCommit);
});
