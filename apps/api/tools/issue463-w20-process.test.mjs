import assert from "node:assert/strict";
import { test } from "node:test";
import { runtimeFailureMetadata } from "./issue463-w20-process.mjs";

test("W20 runtime error only exposes allowlisted S04 diagnostic", () => {
  const raw = [
    "Error: S04 proof key is not provisioned. Protected quota must fail closed.",
    "    at provisionS04RuntimePrivileges (file:///C:/test/s04-runtime-privileges.mjs:31:5)",
    "    at async provisionRuntimeRole (file:///C:/test/provision-runtime-role.mjs:200:3)",
    "password=secret-NEVER-PRINT",
  ].join("\n");
  const result = runtimeFailureMetadata(raw);
  assert.deepEqual(result, {
    cause: "S04_KEY_MISSING", sqlState: null,
    module: "s04-runtime-privileges.mjs:31",
  });
  assert.doesNotMatch(JSON.stringify(result), /secret|password|C:/u);
});

test("W20 unknown diagnostic fails closed without echoing untrusted stderr", () => {
  assert.deepEqual(runtimeFailureMetadata(
    "Error: postgres://migrator:secret@127.0.0.1:1234/db"),
  { cause: "UNCLASSIFIED", sqlState: null, module: null });
});
