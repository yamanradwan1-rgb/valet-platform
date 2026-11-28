import assert from "node:assert/strict";
import { test } from "node:test";
import { w20Receipts } from "./issue463-w20-proof-receipts.mjs";

test("dormant proof receipt requires exact nine passing assertions", () => {
  const pattern = w20Receipts.get("rating feedback LEGACY dormant negative proof");
  assert.ok(pattern);
  assert.ok(pattern.test('{"result":"PASS","assertions":9,"stage":"PREPARE"}'));
  assert.ok(!pattern.test('{"result":"FAIL","assertions":9}'));
  assert.ok(!pattern.test('{"result":"PASS","assertions":8}'));
});

test("PG17 integrity receipt permits only optional ICU assertion variance", () => {
  const pattern = w20Receipts.get("issue463-db-integrity-lock-proof.mjs");
  assert.ok(pattern);
  for (const n of [25, 26]) {
    assert.ok(pattern.test(`{"result":"PASS","assertions":${n},"scope":"DB"}`));
  }
  for (const n of [24, 27]) {
    assert.ok(!pattern.test(`{"result":"PASS","assertions":${n}}`));
  }
});

test("each SQL step rejects every other step's assertion count", () => {
  const counts = new Map([
    ["issue463-p2-disposable-smoke.mjs", 230],
    ["issue463-p2-disposable-privacy-races.mjs", 26],
    ["issue463-p5-disposable-projection.mjs", 7],
    ["issue463-p5-disposable-ma-lk.mjs", 52],
    ["issue463-p5-final-races.mjs", 56],
    ["issue463-p5-extra-ma-lk.mjs", 90],
  ]);
  for (const [name, count] of counts) {
    const pattern = w20Receipts.get(name);
    assert.ok(pattern);
    for (const other of counts.values()) {
      assert.equal(pattern.test(JSON.stringify({ result: "PASS", assertions: other })), count === other);
    }
    assert.ok(!pattern.test(JSON.stringify({ result: "FAIL", assertions: count })));
  }
});
