import assert from "node:assert/strict";
import test from "node:test";
import {
  sanitizedNestedExplain, summarizeMa11LatencyWindow,
} from "./issue463-w17-ma11-nested-structural.mjs";

test("nested EXPLAIN allows structural metrics but never SQL or parameters", () => {
  const secret = "postgresql://example:secret-password@localhost/hidden";
  const report = sanitizedNestedExplain({
    "Query Text": "SELECT sensitive('" + secret + "')",
    "Execution Time": 12.375,
    "Plan": {
      "Node Type": "Nested Loop",
      "Actual Rows": 4,
      "Actual Loops": 2,
      "Shared Hit Blocks": 25,
      "Temp Written Blocks": 1,
      "Relation Name": secret,
      "Index Name": secret,
      Plans: [{
        "Node Type": "Index Scan",
        "Actual Rows": 4,
        "Actual Total Time": 3.275,
        "Filter": secret,
        "Params": [secret],
      }],
    },
  });
  assert.equal(report.actualP5ProvenanceVerified, false);
  assert.equal(report.gateBAcceptance, false);
  assert.equal(report.nodeCount, 2);
  assert.deepEqual(report.nodes[0], {
    depth: 0, nodeType: "Nested Loop", rows: 4, loops: 2,
    sharedHitBlocks: 25, tempWrittenBlocks: 1,
  });
  assert.ok(!JSON.stringify(report).includes(secret));
  assert.ok(!JSON.stringify(report).includes("Query Text"));
});

test("nested EXPLAIN rejects missing nodes, deep plans and unbounded arrays", () => {
  assert.throws(() => sanitizedNestedExplain({ "Query Text": "secret" }));
  assert.throws(() => sanitizedNestedExplain({
    Plan: { "Node Type": "Sort", Plans: Array(65).fill({ "Node Type": "Result" }) },
  }));
  assert.deepEqual(sanitizedNestedExplain({
    Plan: { "Node Type": "database_secret", "Actual Rows": -1 },
  }).nodes, [{ depth: 0, nodeType: "OTHER" }]);
});

test("MA11 analysis distinguishes one fresh first call from 36 warm pairs", () => {
  const cold = summarizeMa11LatencyWindow({
    scope: "CA", phase: "fresh_first_call",
    newMs: [90.2], legacyMs: [74.1],
  });
  assert.equal(cold.tailQualified, false);
  assert.equal(cold.acceptanceEligible, false);
  const warm = summarizeMa11LatencyWindow({
    scope: "LM", phase: "warmed_interleaved",
    newMs: Array.from({ length: 36 }, (_, i) => 10 + i),
    legacyMs: Array.from({ length: 36 }, (_, i) => 5 + i),
  });
  assert.equal(warm.samplesPerSide, 36);
  assert.equal(warm.tailQualified, true);
  assert.equal(warm.candidateP95Ms, 44);
  assert.equal(warm.legacyP95Ms, 39);
  assert.throws(() => summarizeMa11LatencyWindow({
    scope: "CA", phase: "warmed_interleaved",
    newMs: [10], legacyMs: [8],
  }));
});
