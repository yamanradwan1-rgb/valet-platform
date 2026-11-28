import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { snapshotGeneratedDashboardTypes } from "./issue463-p7-generated-types.mjs";

for (const newline of ["\n", "\r\n"]) {
  test("P7 restores only exact Next-generated reference " + JSON.stringify(newline), () => {
    const root = mkdtempSync(join(tmpdir(), "issue463-generated-"));
    try {
      const dir = join(root, "apps/dashboard");
      mkdirSync(dir, { recursive: true });
      const path = join(dir, "next-env.d.ts");
      const original = 'import "./.next/types/routes.d.ts";' + newline + newline + "// note" + newline;
      writeFileSync(path, original);
      const restore = snapshotGeneratedDashboardTypes(root);
      restore();
      const generated = original.replace(newline, newline + 'import "./.next/types/root-params.d.ts";' + newline);
      writeFileSync(path, generated);
      restore();
      assert.equal(readFileSync(path, "utf8"), original);
      const unexpected = generated + "// unexpected" + newline;
      writeFileSync(path, unexpected);
      assert.throws(restore, /unexpected generated dashboard type change/);
      assert.equal(readFileSync(path, "utf8"), unexpected);
    } finally { rmSync(root, { recursive: true, force: true }); }
  });
}

