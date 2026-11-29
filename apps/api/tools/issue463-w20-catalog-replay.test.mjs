import assert from "node:assert/strict";
import { test } from "node:test";
import { createCatalogReplay } from "./issue463-w20-catalog-replay.mjs";

test("W20 official S04/R/Staff replay preserves a distinct catalog receipt", async () => {
  const steps = [];
  const hash = "a".repeat(64);
  const catalogHelper = "packages/database/scripts/issue463-populated-catalog-proof.mjs";
  const prove = createCatalogReplay({
    catalogHelper,
    runProcess: async (label, argv, env, _state, _timeout, diagnose) => {
      assert.equal(argv[1], catalogHelper);
      assert.equal(env.ISSUE463_W20_MIXED,"1");
      assert.equal(diagnose,true);
      steps.push(label);
      return { stdout:JSON.stringify({result:"PASS",stage:"157",
        catalogSha256:hash,ownerContract:"PASS",legacySqlReadiness:"PASS",
        inventory:{roles:9,relations:220,functions:320}}),
      durationMs:1 };
    },
    officialS04Key: async () => { steps.push("official S04"); },
    officialRuntimeProvision: async () => {
      steps.push("official runtime"); return 2;
    },
    officialStaffWriter: async () => {
      steps.push("official Staff"); return 3;
    },
  });
  const report = await prove(157, {}, {}, true);
  assert.deepEqual(steps, [
    "catalog ownership/readiness at 157", "official S04",
    "official runtime", "official Staff",
    "catalog ownership/readiness at 157",
  ]);
  assert.equal(report.result,"PASS");
  assert.equal(report.sha256,hash);
});

test("W20 catalog replay fails closed on ACL drift, never accepts mismatch", async () => {
  let calls = 0;
  const prove = createCatalogReplay({
    catalogHelper:"probe.mjs",
    runProcess:async () => ({
      stdout:JSON.stringify({result:"PASS",stage:"155",
        catalogSha256:String(++calls).repeat(64),
        ownerContract:"PASS",legacySqlReadiness:"PASS",
        inventory:{roles:4}}),
      durationMs:1,
    }),
    officialS04Key:async () => undefined,
    officialRuntimeProvision:async () => 1,
    officialStaffWriter:async () => { throw Error("staff not expected"); },
  });
  await assert.rejects(prove(155, {}, {}, false), /catalog|drift/u);
  assert.equal(calls,2);
});
