// Pure, read-only source attestation and deterministic A/B experiment design.
import { execFileSync } from "node:child_process";

export const W17_AB_SOURCES = Object.freeze({
  baseline155: "cc507a5b25779e12934a3ead846ceb2c8ddff16b",
  current157: "410650bedcd68d7f86d6290a5cd0e2c8fd73076a",
});

export const W17_NEW_MIGRATIONS = Object.freeze([
  "20261127000100_issue463_guest_rating_comments_p2",
  "20261127000200_issue463_management_feedback_reader_p5",
]);

const MIGRATIONS_DIR = "packages/database/prisma/migrations";
const sqlPath = (name) => `${MIGRATIONS_DIR}/${name}/migration.sql`;

function git(root, args) {
  return execFileSync("git", ["-c", "gc.auto=0", ...args], {
    cwd: root, encoding: "utf8", timeout: 20000,
    windowsHide: true, stdio: ["ignore", "pipe", "pipe"],
  }).trim();
}

function inventory(root, rev) {
  const files = git(root, [
    "ls-tree", "-r", "--name-only", rev, MIGRATIONS_DIR,
  ]).split(/\r?\n/u).filter((path) => path.endsWith("/migration.sql"));
  const names = files.map((path) => path.slice(
    MIGRATIONS_DIR.length + 1, -"/migration.sql".length,
  ));
  if (new Set(names).size !== names.length ||
      names.some((name) => !/^[0-9]{14}_[a-z0-9_]+$/u.test(name))) {
    throw new Error("Unrecognized official migration inventory.");
  }
  return new Set(names);
}

export function attestFixtureSources(root) {
  const { baseline155, current157 } = W17_AB_SOURCES;
  for (const rev of Object.values(W17_AB_SOURCES)) {
    if (git(root, ["cat-file", "-t", rev]) !== "commit") {
      throw new Error("Unverified exact source commit.");
    }
  }
  const baseline = inventory(root, baseline155);
  const current = inventory(root, current157);
  if (baseline.size !== 155 || current.size !== 157) {
    throw new Error("Fixture A/B requires exactly 155 and 157 official migrations.");
  }
  if (W17_NEW_MIGRATIONS.some((name) => baseline.has(name) || !current.has(name))) {
    throw new Error("Issue463 P2/P5 migration presence differs from expected.");
  }
  const delta = git(root, [
    "diff", "--name-status", baseline155, current157, "--", MIGRATIONS_DIR,
  ]).split(/\r?\n/u).filter(Boolean).sort();
  const expected = W17_NEW_MIGRATIONS.map((name) => "A\t" + sqlPath(name)).sort();
  if (JSON.stringify(delta) !== JSON.stringify(expected)) {
    throw new Error("Historical migration changes detected: baseline not immutable.");
  }
  const fixtureContractFiles = [
    "apps/api/test/shift-test-context.ts",
    "packages/database/scripts/run-migrate-deploy.mjs",
    "packages/database/scripts/provision-runtime-role.mjs",
    "packages/database/prisma.config.ts",
    "packages/database/package.json",
    "pnpm-workspace.yaml",
  ];
  const fixtureCodeDiff = git(root, [
    "diff", "--name-only", baseline155, current157, "--", ...fixtureContractFiles,
  ]);
  if (fixtureCodeDiff !== "") {
    throw new Error("Fixture setup/provisioning changed; A/B is not migration-only.");
  }
  return Object.freeze({
    baseline: baseline155, candidate: current157,
    baselineMigrations: baseline.size, candidateMigrations: current.size,
    appendedMigrations: [...W17_NEW_MIGRATIONS],
    sharedSetupImplementation: true,
  });
}

export function alternatingFixtures(pairs = 4, start = "baseline155") {
  if (!Number.isInteger(pairs) || pairs < 2 || pairs > 8 ||
      !Object.hasOwn(W17_AB_SOURCES, start)) {
    throw new Error("A/B requires 2–8 sequential pairs and a pinned starting arm.");
  }
  const other = start === "baseline155" ? "current157" : "baseline155";
  return Array.from({ length: pairs * 2 }, (_, i) => ({
    index: i + 1, pair: Math.floor(i / 2) + 1,
    arm: i % 2 === 0 ? start : other,
  }));
}

function median(values) {
  const sorted = [...values].sort((a, b) => a - b);
  if (!sorted.length) throw new Error("Cannot summarize empty timing set.");
  const midpoint = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[midpoint] :
    (sorted[midpoint - 1] + sorted[midpoint]) / 2;
}

const phases = ["create", "migrate", "provision", "teardown"];
const round = (value) => Math.round(value * 10) / 10;

export function summarizeFixtureTimings(rows) {
  const byArm = {};
  for (const arm of Object.keys(W17_AB_SOURCES)) {
    const subset = rows.filter((row) => row.arm === arm);
    if (!subset.length) throw new Error("Both A/B arms need measurements.");
    byArm[arm] = {};
    for (const phase of phases) {
      if (subset.some((row) => !Number.isFinite(row.ms?.[phase]) ||
          row.ms[phase] < 0)) {
        throw new Error("Missing or invalid A/B phase measurement.");
      }
      byArm[arm][phase + "MedianMs"] = round(median(
        subset.map((row) => row.ms[phase]),
      ));
    }
    byArm[arm].setupMedianMs = round(median(subset.map((row) =>
      row.ms.create + row.ms.migrate + row.ms.provision,
    )));
  }
  const paired = [];
  for (const pair of new Set(rows.map((row) => row.pair))) {
    const group = rows.filter((row) => row.pair === pair);
    if (group.length !== 2 || new Set(group.map((row) => row.arm)).size !== 2) {
      throw new Error("A/B pair must contain one of each pinned arm.");
    }
    const a = group.find((row) => row.arm === "baseline155");
    const b = group.find((row) => row.arm === "current157");
    paired.push({
      pair,
      createDeltaMs: round(b.ms.create - a.ms.create),
      migrateDeltaMs: round(b.ms.migrate - a.ms.migrate),
      provisionDeltaMs: round(b.ms.provision - a.ms.provision),
      teardownDeltaMs: round(b.ms.teardown - a.ms.teardown),
      setupDeltaMs: round(
        b.ms.create + b.ms.migrate + b.ms.provision -
        (a.ms.create + a.ms.migrate + a.ms.provision),
      ),
    });
  }
  return {
    byArm, paired,
    pairedSetupDeltaMedianMs: round(median(paired.map((row) => row.setupDeltaMs))),
  };
}

// An unsuccessful A/B must never turn a subset into an acceptance verdict.
// Preserve only numeric timings from *fully successful* sequential A/B pairs;
// do not expose a partially torn-down fixture's measurements as completed.
export function summarizePartialFixtureTimings(rows) {
  if (!Array.isArray(rows) || rows.length > 8) {
    throw new Error("Invalid partial A/B measurement inventory.");
  }
  // No complete A/B pair exists; keep the legacy sanitized completed counter.
  if (rows.length < 2) return null;
  const verified = rows.map((row, i) => {
    const index = i + 1;
    const arm = index % 2 ? "baseline155" : "current157";
    if (row?.index !== index || row?.pair !== Math.ceil(index / 2) ||
        row?.arm !== arm || row?.migrations !== (index % 2 ? 155 : 157) ||
        phases.some((phase) => !Number.isFinite(row.ms?.[phase]) ||
          row.ms[phase] < 0 || row.ms[phase] > 1_000_000)) {
      throw new Error("Unverified partial A/B phase measurement.");
    }
    return {
      index, pair: row.pair, arm, migrations: row.migrations,
      ms: Object.fromEntries(phases.map((phase) => [phase, row.ms[phase]])),
    };
  });
  const paired = verified.slice(0, Math.floor(verified.length / 2) * 2);
  if (!paired.length) return null;
  return {
    classification: "PARTIAL_NOT_PASS",
    acceptanceEligible: false,
    measuredPairs: paired.length / 2,
    expectedPairs: 4,
    completedPairTimings: paired,
    // Statistics are exploratory and cannot represent a completed A/B run.
    exploratorySummary: summarizeFixtureTimings(paired),
    unpairedSuccessfulFixtureExcluded: verified.length - paired.length,
  };
}
