import assert from "node:assert/strict";
import test from "node:test";
import { measureMa11FirstConnection } from "./issue463-ma11-first-connection.mjs";

test("fresh CA/LM uses independent first-use sessions with reversed order", async () => {
  const calls = [];
  let ordinal = 0;
  class Client {
    id = ++ordinal;
    constructor({ connectionString }) {
      assert.equal(connectionString, "synthetic-test-only-url");
    }
    async connect() { calls.push([this.id,"connect"]); }
    async query(sql, values) {
      if (sql.startsWith("SET ")) return { rows: [] };
      calls.push([this.id,sql,values]);
      return { rows: [{ value: { scope: sql } }] };
    }
    async end() { calls.push([this.id,"end"]); }
  }
  for (const scope of ["CA", "LM"]) {
    const first = await measureMa11FirstConnection({
      pg: { Client }, url: "synthetic-test-only-url", scope,
      newSql: "QUERY_NEW", oldSql: "QUERY_OLD",
      args: [scope], legacyArgs: ["old",scope],
    });
    assert.deepEqual(first.firstConnection.order,
      scope === "CA" ? ["new","old"] : ["old","new"]);
    assert.equal(first.firstConnection.physicalCacheColdProven,false);
    assert.equal(first.firstConnection.tailQualified,false);
    assert.equal(first.firstConnection.acceptanceEligible,false);
    assert.deepEqual(first.values.new,{scope:"QUERY_NEW"});
    assert.deepEqual(first.values.old,{scope:"QUERY_OLD"});
  }
  assert.deepEqual(calls.filter(([,method]) =>
    method.startsWith("QUERY_")).map(([,method])=>method),
  ["QUERY_NEW","QUERY_OLD","QUERY_OLD","QUERY_NEW"]);
  assert.equal(calls.filter(([,method])=>method==="end").length,4);
});
