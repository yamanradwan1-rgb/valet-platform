// Test-only first feature-call timing on two independent fresh runtime sessions.
// This is NOT a physical cold-buffer/page-cache measurement.
import { performance } from "node:perf_hooks";
import {
  summarizeMa11LatencyWindow,
} from "../../../scripts/test-harness/issue463-w17-ma11-nested-structural.mjs";

export async function measureMa11FirstConnection({
  pg, url, scope, newSql, oldSql, args, legacyArgs,
}) {
  const clients = [
    new pg.Client({ connectionString: url }),
    new pg.Client({ connectionString: url }),
  ];
  const measurements = {}, values = {};
  try {
    for (const client of clients) {
      await client.connect();
      await client.query("SET statement_timeout='20s'");
    }
    // CA and LM reverse order, limiting (not eliminating) cache order bias.
    const ordered = scope === "CA" ? ["new", "old"] : ["old", "new"];
    for (const kind of ordered) {
      const i = kind === "new" ? 0 : 1;
      const start = performance.now();
      const result = await clients[i].query(
        kind === "new" ? newSql : oldSql,
        kind === "new" ? args : legacyArgs,
      );
      measurements[kind] = Math.round((performance.now() - start) * 1000) / 1000;
      values[kind] = result.rows[0].value;
    }
    return {
      values,
      firstConnection: {
        ...summarizeMa11LatencyWindow({
          scope, phase: "fresh_first_call",
          newMs: [measurements.new], legacyMs: [measurements.old],
        }),
        order: ordered, physicalCacheColdProven: false,
      },
    };
  } finally {
    let closeFailed = false;
    for (const client of clients) {
      try { await client.end(); }
      catch { closeFailed = true; }
    }
    if (closeFailed) {
      throw new Error("MA11 fresh runtime sessions did not close cleanly.");
    }
  }
}
