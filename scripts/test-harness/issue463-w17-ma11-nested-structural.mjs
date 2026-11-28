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
