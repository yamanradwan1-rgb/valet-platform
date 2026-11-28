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
