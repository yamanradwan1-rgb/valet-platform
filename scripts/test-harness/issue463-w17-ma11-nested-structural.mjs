// Source-only structural extractor for a FUTURE separately authorized
// auto_explain nested-statement capture. Never log unfiltered PostgreSQL JSON:
// it may contain Query Text, Params and synthetic/private row content.
const NODE_TYPES = new Set([
  "Aggregate", "Append", "Bitmap Heap Scan", "Bitmap Index Scan",
  "CTE Scan", "Function Scan", "Gather", "Gather Merge", "Group",
  "Hash", "Hash Join", "Incremental Sort", "Index Only Scan",
  "Index Scan", "Limit", "Materialize", "Memoize", "Merge Join",
  "Nested Loop", "Result", "Seq Scan", "Sort", "Subquery Scan",
  "Tid Scan", "Unique", "Values Scan", "WindowAgg",
]);

const METRICS = Object.freeze({
  "Actual Rows": "rows",
  "Actual Loops": "loops",
  "Actual Startup Time": "startupMs",
  "Actual Total Time": "totalMs",
  "Shared Hit Blocks": "sharedHitBlocks",
  "Shared Read Blocks": "sharedReadBlocks",
  "Temp Read Blocks": "tempReadBlocks",
  "Temp Written Blocks": "tempWrittenBlocks",
});

function finiteMetric(value) {
  return typeof value === "number" && Number.isFinite(value) &&
    value >= 0 && value <= 1_000_000_000_000 ? value : null;
}

export function sanitizedNestedExplain(planDocument) {
  if (!planDocument || typeof planDocument !== "object" ||
      Array.isArray(planDocument) || !planDocument.Plan) {
    throw new Error("Nested EXPLAIN requires an actual structured plan document.");
  }
  const nodes = [];
  const walk = (node, depth = 0) => {
    if (!node || typeof node !== "object" || Array.isArray(node) ||
        depth > 32 || nodes.length >= 256) {
      throw new Error("Nested EXPLAIN shape exceeds safe structural bounds.");
    }
    const rawType = node["Node Type"];
    if (typeof rawType !== "string") {
      throw new Error("Nested EXPLAIN node has no type.");
    }
    const result = {
      depth,
      nodeType: NODE_TYPES.has(rawType) ? rawType : "OTHER",
    };
    for (const [source, name] of Object.entries(METRICS)) {
      const value = finiteMetric(node[source]);
      if (value !== null) result[name] = value;
    }
    nodes.push(result);
    const children = node.Plans ?? [];
    if (!Array.isArray(children) || children.length > 64) {
      throw new Error("Nested EXPLAIN child list exceeds safe bounds.");
    }
    for (const child of children) walk(child, depth + 1);
  };
  walk(planDocument.Plan);
  return {
    kind: "STRUCTURAL_ONLY",
    // No standalone JSON extraction proves it came from the real P5 function.
    actualP5ProvenanceVerified: false,
    gateBAcceptance: false,
    executionMs: finiteMetric(planDocument["Execution Time"]),
    nodeCount: nodes.length,
    nodes,
  };
}

function percentile(samples, fraction) {
  const ordered = [...samples].sort((a, b) => a - b);
  return Math.round(ordered[Math.ceil(fraction * ordered.length) - 1] * 1000) / 1000;
}

export function summarizeMa11LatencyWindow({ scope, phase, newMs, legacyMs }) {
  if (!["CA", "LM"].includes(scope) ||
      !["fresh_first_call", "warmed_interleaved"].includes(phase) ||
      !Array.isArray(newMs) || !Array.isArray(legacyMs) ||
      newMs.length !== legacyMs.length ||
      newMs.length !== (phase === "fresh_first_call" ? 1 : 36) ||
      [...newMs, ...legacyMs].some((v) => finiteMetric(v) === null)) {
    throw new Error("MA11 latency windows require complete comparable samples.");
  }
  return {
    scope, phase, samplesPerSide: newMs.length,
    candidateP50Ms: percentile(newMs, 0.5),
    candidateP95Ms: percentile(newMs, 0.95),
    legacyP50Ms: percentile(legacyMs, 0.5),
    legacyP95Ms: percentile(legacyMs, 0.95),
    // For one fresh first call, p95 is mechanically that same observation;
    // do not misrepresent a single observation as a measured tail percentile.
    tailQualified: phase === "warmed_interleaved",
    acceptanceEligible: false,
  };
}

// PostgreSQL jsonlog's message includes the auto_explain JSON plan and its
// original Query Text. Both are UNTRUSTED; no query text or IDs are returned.
// Attribution requires a unique, separately connected runtime backend for
// each scope that executes exactly one actual P5 call after setup.
export function extractOwnedP5NestedPlans(rawJsonl, witnesses) {
  if (typeof rawJsonl !== "string" || rawJsonl.length > 2_000_000 ||
      !Array.isArray(witnesses) || witnesses.length !== 2 ||
      new Set(witnesses.map((item) => item.scope)).size !== 2 ||
      witnesses.some((item) =>
        !["CA", "LM"].includes(item.scope) ||
        !Number.isInteger(item.pid) || item.pid <= 0 ||
        item.app !== "issue463_ma11_nested_" + item.scope ||
        !/^issue463_p7_[a-f0-9]{12}$/u.test(item.db ?? ""))) {
    throw new Error("MA11 nested log provenance witnesses invalid.");
  }
  const lines = rawJsonl.split(/\r?\n/u).filter(Boolean);
  if (lines.length > 1000) throw new Error("MA11 nested log span unbounded.");
  const results = {};
  for (const witness of witnesses) {
    const plans = [];
    let actualP5Outer = 0;
    for (const line of lines) {
      let row;
      try { row = JSON.parse(line); }
      catch { throw new Error("MA11 JSON log span is not complete."); }
      if (row.pid !== witness.pid || row.application_name !== witness.app) continue;
      if (row.user !== "issue463_p7_runtime" || row.dbname !== witness.db) {
        throw new Error("MA11 nested backend scope/principal changed.");
      }
      const message = row.message;
      if (typeof message !== "string" ||
          !/^duration: [0-9.]+ ms\s+plan:\s*\{/u.test(message)) continue;
      const start = message.indexOf("{");
      let decoded;
      try { decoded = JSON.parse(message.slice(start)); }
      catch { throw new Error("MA11 nested auto_explain JSON invalid."); }
      // PostgreSQL's auto_explain.c changes Explain's JSON [ ... ] into a
      // single { ... } object before passing it to ereport() (PG17 source).
      if (!decoded || typeof decoded !== "object" || Array.isArray(decoded)) {
        throw new Error("MA11 nested auto_explain shape invalid.");
      }
      const document = decoded;
      const sourceText = document?.["Query Text"];
      // Query Text is validated in memory and never copied into evidence.
      if (typeof sourceText !== "string") {
        throw new Error("MA11 cannot attest nested plan query provenance.");
      }
      const structural = sanitizedNestedExplain(document);
      if (sourceText.startsWith("SELECT public.management_rating_feedback_projection(") &&
          sourceText.includes("$9::date")) {
        actualP5Outer++;
      } else if (structural.nodes.some((node) =>
        node.nodeType !== "Result" && node.nodeType !== "OTHER")) {
        plans.push(structural);
      }
    }
    if (actualP5Outer !== 1 || plans.length === 0 || plans.length > 24) {
      throw new Error("MA11 requires one actual P5 call and nested SQL evidence.");
    }
    results[witness.scope] = {
      captureKind: "ACTUAL_P5_NESTED_AUTO_EXPLAIN",
      actualP5ProvenanceVerified: true,
      nestedPlanCount: plans.length,
      // Plans are scoped to a single runtime PID and exact P5 statement;
      // they were not generated from the diagnostic mirror SQL.
      nestedPlans: plans.map(({ actualP5ProvenanceVerified, ...item }) => item),
      rawLogsExported: false,
      physicalCacheColdProven: false,
    };
  }
  return results;
}
