import assert from "node:assert/strict";
import test from "node:test";
import {
  assertOwnedMa11AdminUrl, MA11_ROLE_GUCS,
} from "./issue463-ma11-nested-query-proof.mjs";
import {
  MA11_NESTED_PG_OPTIONS,ownedPg17QueryProfile,
} from "../../../apps/api/tools/issue463-browser-proof-docker.mjs";

const db = "issue463_p7_012345abcdef";
const url = (role) =>
  "postgresql://"+role+":"+
    (role==="postgres"?"synthetic-admin":"synthetic-runtime")+
    "@127.0.0.1:54331/"+db;
const env = () => ({
  NODE_ENV: "test", ISSUE463_MA11_QUERY_PROOF: "ENABLE_OWNED_NESTED",
  RATING_FEEDBACK_ATTESTED_DATABASE: db,
  ISSUE463_MA11_ADMIN_DATABASE_URL: url("postgres"),
  DATABASE_URL: url("issue463_p7_runtime"),
});

test("nested capture is bound to owned disposable admin and runtime identities", () => {
  assert.equal(assertOwnedMa11AdminUrl(env()), db);
  for (const bad of [
    { NODE_ENV: "production" },
    { DATABASE_URL: url("postgres") },
    { ISSUE463_MA11_ADMIN_DATABASE_URL: url("issue463_p7_migrator") },
    { ISSUE463_MA11_ADMIN_DATABASE_URL: url("postgres").replace("54331","54332") },
    { ISSUE463_MA11_QUERY_PROOF: undefined },
    { ISSUE463_MA11_ADMIN_DATABASE_URL: url("postgres").replace("synthetic-admin","equal"),
      DATABASE_URL:url("issue463_p7_runtime").replace("synthetic-runtime","equal") },
  ]) {
    assert.throws(() => assertOwnedMa11AdminUrl({ ...env(), ...bad }));
  }
});

test("owned PG17 logger requires JSON tmpfs logs and zero parameter capture", () => {
  assert.deepEqual(ownedPg17QueryProfile(), []);
  assert.equal(ownedPg17QueryProfile({ma11Nested:true}), MA11_NESTED_PG_OPTIONS);
  assert.throws(() => ownedPg17QueryProfile({ma11Nested:false}));
  assert.throws(() => ownedPg17QueryProfile({ma11Nested:true,logging:"any"}));
  const joined = MA11_NESTED_PG_OPTIONS.join(" ");
  for (const setting of [
    "shared_preload_libraries=auto_explain",
    "logging_collector=on", "log_destination=jsonlog",
    "log_directory=ma11_nested_logs",
    "log_parameter_max_length=0",
    "log_parameter_max_length_on_error=0",
    "auto_explain.log_min_duration=-1",
    "auto_explain.log_parameter_max_length=0",
  ]) assert.ok(joined.includes(setting), setting);
  assert.equal(MA11_ROLE_GUCS.find(([name]) =>
    name === "auto_explain.log_parameter_max_length")[1], "0");
  assert.equal(MA11_ROLE_GUCS.find(([name]) =>
    name === "auto_explain.log_nested_statements")[1], "on");
  assert.ok(!joined.includes("log_statement=all"));
});
