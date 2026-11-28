import assert from "node:assert/strict";
import test from "node:test";
import {
  alternatingFixtures, summarizeFixtureTimings,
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
