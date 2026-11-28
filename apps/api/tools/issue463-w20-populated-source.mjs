import { Buffer } from "node:buffer";
// Committed raw Git bytes are the sole historical migration input for W20.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync,
} from "node:fs";
import { join } from "node:path";

const prefix = "packages/database/prisma/migrations/";
const filename = /^[0-9]{14}_[a-z0-9_]+$/u;
export const upgradeMigrations = Object.freeze([
  "20261127000100_issue463_guest_rating_comments_p2",
  "20261127000200_issue463_management_feedback_reader_p5",
]);
export const legacyBinaryCommit = "b02cad5eca2011e6be415b6f078206e3615998c3";
export const legacyS04ReadinessSignatures = Object.freeze([
  "public.s04_counted(text,text,uuid,bigint,text)",
  "public.s04_reserve(text,text,uuid,bigint,text)",
  "public.s04_finalize(uuid,text,text,text,uuid,bigint,text)",
  "public.s04_guest_classified(text,text,text,integer,integer,integer,integer,integer,integer,integer,uuid,bigint,text)",
  "public.s04_cleanup_nonces()",
  "public.cleanup_expired_anti_abuse_events()",
]);
export const legacyBrowserReadinessSignatures = Object.freeze([
  "public.guest_browser_enroll(text,text)",
  "public.guest_browser_exchange(text,text,text)",
  "public.guest_browser_prepare_context(text,text,text,text)",
  "public.guest_browser_switch_context(text,text,text,text)",
  "public.guest_browser_reconcile_switch(text,text,text)",
  "public.guest_browser_resolve(text,boolean)",
  "public.guest_browser_end(text)",
  "public.guest_browser_rating_submit(text,integer)",
]);

function git(root, args, options = {}) {
  return execFileSync("git", args, {
    cwd: root, windowsHide: true, timeout: 30000,
    maxBuffer: 16 * 1024 * 1024, ...options,
  });
}

export function committedBlob(root, path) {
  if (!path.startsWith("packages/database/prisma/") ||
      path.includes("..") || path.includes("\\"))
    throw Error("Issue463 W20 unexpected committed source path.");
  return git(root, ["show", "HEAD:" + path]);
}

const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");

export function committedUpgradeManifest(root) {
  const files = git(root, [
    "ls-tree", "-r", "--name-only", "-z", "HEAD", "--",
    "packages/database/prisma/migrations",
  ]).toString("utf8").split("\0").filter(Boolean);
  const migrations = files.filter((path) => path.endsWith("/migration.sql"))
    .map((path) => path.slice(prefix.length, -"/migration.sql".length));
  assert.equal(migrations.length, 157, "exact 157 migration source inventory");
  assert.equal(new Set(migrations).size, 157, "unique migration identifiers");
  for (const name of migrations) {
    assert.match(name, filename, "canonical migration directory name");
  }
  const sorted = [...migrations].sort();
  assert.deepEqual(migrations, sorted, "committed migration order");
  assert.deepEqual(sorted.slice(-2), upgradeMigrations,
    "only P2/P5 appended after historical baseline");
  assert.equal(files.length, 158, "no extra migration-directory payload");
  assert.ok(files.includes(prefix + "migration_lock.toml"),
    "committed Prisma migration lock file exists");
  const digests = new Map();
  for (const name of sorted) {
    const path = prefix + name + "/migration.sql";
    digests.set(name, sha256(committedBlob(root, path)));
  }
  const schemaPath = "packages/database/prisma/schema.prisma";
  const lockPath = prefix + "migration_lock.toml";
  const schemaHash = sha256(committedBlob(root, schemaPath));
  const lockHash = sha256(committedBlob(root, lockPath));
  const manifestHash = sha256(Buffer.from(sorted.map(
    (name) => name + ":" + digests.get(name),
  ).join("\n") + "\n", "utf8"));
  const historicalManifestHash = sha256(Buffer.from(sorted.slice(0, 155).map(
    (name) => name + ":" + digests.get(name),
  ).join("\n") + "\n", "utf8"));
  return Object.freeze({
    migrations: sorted, digests, schemaHash, lockHash, manifestHash,
    historicalManifestHash,
    history: sorted.slice(0, 155),
  });
}

export function attestLegacyBinaryBaseline(root, manifest) {
  for (const path of ["pnpm-lock.yaml", "pnpm-workspace.yaml",
    "apps/api/package.json", "packages/contracts/package.json"]) {
    assert.equal(git(root, ["rev-parse", legacyBinaryCommit + ":" + path])
      .toString("utf8").trim(),
    git(root, ["rev-parse", "HEAD:" + path]).toString("utf8").trim(),
    "baseline pinned dependency manifest differs: " + path);
  }
  const baseline = git(root, ["ls-tree", "-r", "--name-only", "-z",
    legacyBinaryCommit, "--", "packages/database/prisma/migrations"])
    .toString("utf8").split("\0").filter(Boolean);
  assert.deepEqual(baseline, [
    ...manifest.history.map((name) => prefix + name + "/migration.sql"),
    prefix + "migration_lock.toml",
  ].sort(), "baseline old binary owns identical historical 155 inventory");
  const changed = git(root, ["diff", "--name-only", "-z",
    legacyBinaryCommit, "HEAD", "--", "packages/database/prisma/migrations"])
    .toString("utf8").split("\0").filter(Boolean);
  assert.deepEqual(changed, upgradeMigrations.map(
    (name) => prefix + name + "/migration.sql"),
  "baseline and new binary differ ONLY by P2/P5 migrations");
  const apiFile = "apps/api/src/modules/guest-access/guest-rating-command.ts";
  const oldCommand = git(root, ["show", legacyBinaryCommit + ":" + apiFile])
    .toString("utf8");
  assert.match(oldCommand, /guest_rating_submit\(\$1, \$2\)/u,
    "old API SQL binary calls bearer 2arg");
  assert.match(oldCommand, /guest_browser_rating_submit\(\$1, \$2\)/u,
    "old API SQL binary calls browser 2arg");
  assert.doesNotMatch(oldCommand, /scoped\?: ScopedFeedback/u,
    "old binary has no scoped 4arg path");
  const controller = git(root, ["show", legacyBinaryCommit +
    ":apps/api/src/modules/guest-access/guest-rating.controller.ts"])
    .toString("utf8");
  assert.match(controller, /guestRatingSubmissionRequestSchema\.safeParse\(body\)/u,
    "old binary selects strict legacy request schema");
  const contract = git(root, ["show", legacyBinaryCommit +
    ":packages/contracts/src/guest-rating.ts"]).toString("utf8");
  assert.match(contract, /\.object\(\{ rating: guestRatingValueSchema \}\)\s*\.strict\(\)/u,
    "old client API strict schema rejects new scoped fields");
  const newContract = git(root, ["show",
    "HEAD:packages/contracts/src/guest-rating.ts"]).toString("utf8");
  assert.match(newContract, /guestRatingScopedFeedbackRequestSchema/u);
  assert.match(newContract, /expectedValetSessionId:\s*z\.string\(\)\.uuid\(\)/u);
  assert.match(newContract, /comment:\s*z\.union\(/u);
  assert.match(newContract, /guestRatingSubmissionUnionSchema/u,
    "new HTTP payload uses the integrated scoped client contract");
  const main = git(root, ["show", legacyBinaryCommit +
    ":apps/api/src/main.ts"]).toString("utf8");
  assert.match(main, /ISSUE300_R2_LOCAL_API_ONLY === "1"/u,
    "pinned old Nest bootstrap requires explicit loopback-only control");
  assert.match(main, /app\.listen\(port, "127\.0\.0\.1"\)/u,
    "pinned old Nest bootstrap supports loopback-only binding");
  const readiness = git(root, ["show", legacyBinaryCommit +
    ":apps/api/src/common/database/runtime-database-readiness.ts"])
    .toString("utf8");
  for (const signature of [
    ...legacyS04ReadinessSignatures, ...legacyBrowserReadinessSignatures]) {
    assert.ok(readiness.includes("'" + signature + "'"),
      "pinned old readiness SQL changed for " + signature);
  }
  const pushPolicy = git(root, ["show", legacyBinaryCommit +
    ":apps/api/src/modules/staff-push/staff-push-operational-policy.ts"])
    .toString("utf8");
  assert.match(main,/readStaffPushOperationalPolicy\(process\.env\)/u,
    "old binary validates Staff Push before Nest startup");
  for (const [field, value] of [
    ["activeRegistrationStaleDays",30],["cleanupIntervalHours",24],
    ["intentDeliveryRetentionDays",7],["intentTtlSeconds",300],
    ["leaseDurationSeconds",30],["maxAttempts",4],["policyVersion",1],
    ["providerCallTimeoutSeconds",10],["retryCapSeconds",60],
    ["retryMinimumSeconds",10],["terminalRegistrationRetentionDays",30]]) {
    assert.ok(pushPolicy.includes(field + ": " + value),
      "pinned Staff Push acceptedV1 constant changed: " + field);
  }
  return legacyBinaryCommit;
}

function writeExact(path, bytes) {
  writeFileSync(path, bytes, { flag: "wx" });
  assert.equal(sha256(readFileSync(path)), sha256(bytes),
    "staged raw source bytes changed during copy");
}

export function assertStagedUpgrade(stage, manifest, upgraded) {
  const migrationsDir = join(stage, "prisma", "migrations");
  const directories = readdirSync(migrationsDir, { withFileTypes: true });
  const actual = directories.filter((entry) => entry.isDirectory())
    .map((entry) => entry.name).sort();
  const expected = upgraded ? manifest.migrations : manifest.history;
  assert.deepEqual(actual, expected, "exact staged migration directories");
  assert.deepEqual(directories.filter((entry) => entry.isFile())
    .map((entry) => entry.name), ["migration_lock.toml"],
  "staged migration lock is the only root file");
  assert.equal(sha256(readFileSync(join(stage, "prisma", "schema.prisma"))),
    manifest.schemaHash, "exact committed Prisma schema bytes");
  assert.equal(sha256(readFileSync(join(migrationsDir, "migration_lock.toml"))),
    manifest.lockHash, "exact committed Prisma migration lock bytes");
  for (const name of expected) {
    const directory = join(migrationsDir, name);
    assert.deepEqual(readdirSync(directory), ["migration.sql"],
      "only exact migration.sql in staged directory");
    assert.equal(sha256(readFileSync(join(directory, "migration.sql"))),
      manifest.digests.get(name), "staged migration checksum " + name);
  }
}

export function stageCommittedUpgrade(root, stage, manifest, upgraded = false) {
  const migrationsDir = join(stage, "prisma", "migrations");
  if (!upgraded) {
    assert.equal(existsSync(migrationsDir), false,
      "historical staging root must be pristine");
    mkdirSync(migrationsDir, { recursive: true });
    writeExact(join(stage, "prisma", "schema.prisma"),
      committedBlob(root, "packages/database/prisma/schema.prisma"));
    writeExact(join(migrationsDir, "migration_lock.toml"),
      committedBlob(root, prefix + "migration_lock.toml"));
    for (const name of manifest.history) {
      const directory = join(migrationsDir, name);
      mkdirSync(directory);
      writeExact(join(directory, "migration.sql"),
        committedBlob(root, prefix + name + "/migration.sql"));
    }
  } else {
    assertStagedUpgrade(stage, manifest, false);
    for (const name of upgradeMigrations) {
      const directory = join(migrationsDir, name);
      mkdirSync(directory);
      writeExact(join(directory, "migration.sql"),
        committedBlob(root, prefix + name + "/migration.sql"));
    }
  }
  assertStagedUpgrade(stage, manifest, upgraded);
  return { count: upgraded ? 157 : 155, manifestHash: manifest.manifestHash };
}
