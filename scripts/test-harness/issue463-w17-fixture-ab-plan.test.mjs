import assert from "node:assert/strict";
import test from "node:test";
import {
  alternatingFixtures, summarizeFixtureTimings, summarizePartialFixtureTimings,
} from "./issue463-w17-fixture-ab-plan.mjs";

test("fixture A/B alternates complete balanced pairs without skipping an arm", () => {
  const rows = alternatingFixtures(4);
  assert.equal(rows.length, 8);
  assert.deepEqual(rows.map((row) => row.arm), [
    "baseline155", "current157", "baseline155", "current157",
    "baseline155", "current157", "baseline155", "current157",
  ]);
  assert.deepEqual(alternatingFixtures(2, "current157").map((row) => row.arm), [
    "current157", "baseline155", "current157", "baseline155",
  ]);
  assert.throws(() => alternatingFixtures(0), /2–8/);
  assert.throws(() => alternatingFixtures(9), /2–8/);
});

test("failed A/B retains only successfully completed numeric pairs, never PASS", () => {
  const rows = alternatingFixtures(4).slice(0, 6).map((item, i) => ({
    ...item, migrations: item.arm === "baseline155" ? 155 : 157,
    ms: {
      create: 10 + i, migrate: 3000 + 100 * i,
      provision: 1200 + 20 * i, teardown: 50 + i,
    },
    privateCredential: "must-not-appear",
  }));
  const partial = summarizePartialFixtureTimings(rows);
  assert.equal(partial.classification, "PARTIAL_NOT_PASS");
  assert.equal(partial.acceptanceEligible, false);
  assert.equal(partial.expectedPairs, 4);
  assert.equal(partial.measuredPairs, 3);
  assert.equal(partial.completedPairTimings.length, 6);
  assert.equal(partial.completedPairTimings[0].ms.migrate, 3000);
  assert.equal(partial.completedPairTimings[5].ms.provision, 1300);
  assert.deepEqual(partial.exploratorySummary.paired.map((row) => row.migrateDeltaMs),
    [100, 100, 100]);
  assert.ok(!JSON.stringify(partial).includes("must-not-appear"));
  const odd = summarizePartialFixtureTimings(rows.slice(0, 5));
  assert.equal(odd.measuredPairs, 2);
  assert.equal(odd.unpairedSuccessfulFixtureExcluded, 1);
  assert.equal(odd.completedPairTimings.length, 4);
  assert.equal(summarizePartialFixtureTimings([]), null);
  assert.throws(() => summarizePartialFixtureTimings(rows.map((row, i) =>
    i === 4 ? { ...row, ms: { ...row.ms, teardown: -1 } } : row)));
});

test("paired timing summaries retain individual phases and compare same pair", () => {
  const samples = alternatingFixtures(2).map((row) => ({
    ...row,
    ms: row.arm === "baseline155"
      ? { create: 10, migrate: 100, provision: 20, teardown: 5 }
      : { create: 12, migrate: 130, provision: 23, teardown: 6 },
  }));
  const result = summarizeFixtureTimings(samples);
  assert.equal(result.byArm.baseline155.setupMedianMs, 130);
  assert.equal(result.byArm.current157.setupMedianMs, 165);
  assert.equal(result.pairedSetupDeltaMedianMs, 35);
  assert.deepEqual(result.paired.map((row) => row.migrateDeltaMs), [30, 30]);
  assert.throws(() => summarizeFixtureTimings(samples.slice(0, 3)),
    /one of each pinned arm/);
  assert.throws(() => summarizeFixtureTimings(samples.map((row, i) =>
    i === 2 ? { ...row, ms: { ...row.ms, teardown: -1 } } : row,
  )), /Missing or invalid/);
});
