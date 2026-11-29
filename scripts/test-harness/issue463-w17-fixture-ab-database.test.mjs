import assert from "node:assert/strict";
import test from "node:test";
import { abContext, abFailure } from "./issue463-w17-fixture-ab-diagnostics.mjs";
import { removeFixture } from "./issue463-w17-fixture-ab-database.mjs";

const identity = Object.freeze({
  prefix: "0123456789ab", port: 19991, migratorSecret: "synthetic-no-db",
});
const database = "w17_ab_0123456789ab_7";
const role = "w17_ab_role_0123456789ab_7";

function fixtureClient(failQuery = null) {
  const calls = [];
  return {
    calls,
    async connect() { calls.push("connect"); },
    async end() { calls.push("disconnect"); },
    async query(sql, params) {
      calls.push(sql);
      if (failQuery && sql.startsWith(failQuery)) {
        const error = new Error("synthetic secret-bearing SQL detail");
        error.code = "42501";
        throw error;
      }
      if (sql.startsWith("SELECT current_user"))
        return { rows: [{ principal: "valet", db: "valet" }] };
      if (sql.includes("FROM pg_database WHERE datname=$1")) {
        assert.deepEqual(params, [database]);
        return { rows: [{ owner: "valet" }] };
      }
      if (sql.includes("FROM pg_roles WHERE rolname=$1")) {
        assert.deepEqual(params, [role]);
        return { rows: [{ rolcanlogin: true, rolsuper: false }] };
      }
      return { rows: [] };
    },
  };
}
const step = async (name, action) => {
  try { return await action(); }
  catch (error) { throw abFailure(error, abContext(name, "baseline155", 7)); }
};

test("owned teardown independently tags database DROP and role DROP", async () => {
  const client = fixtureClient();
  const stages = [];
  await removeFixture(identity, database, role, {
    client,
    stage: async (name, action) => {
      stages.push(name);
      return step(name, action);
    },
  });
  assert.deepEqual(stages, [
    "fixture_teardown_connect", "fixture_teardown_db_identity",
    "fixture_teardown_drop_db", "fixture_teardown_role_identity",
    "fixture_teardown_drop_role", "fixture_teardown_disconnect",
  ]);
  assert.ok(client.calls.includes(`DROP DATABASE "${database}" WITH (FORCE)`));
  assert.ok(client.calls.includes(`DROP ROLE "${role}"`));
});

test("DROP FORCE 42501 stays bound to exact DB substage, no role drop", async () => {
  const client = fixtureClient("DROP DATABASE");
  await assert.rejects(
    removeFixture(identity, database, role, { client, stage: step }),
    (error) => error.context?.stage === "fixture_teardown_drop_db" &&
      error.context?.arm === "baseline155" &&
      error.context?.index === 7 &&
      error.code === "SQLSTATE_42501",
  );
  assert.ok(!client.calls.some((statement) => statement.startsWith("DROP ROLE")));
  assert.equal(client.calls.at(-1), "disconnect");
});

test("role DROP 42501 stays bound to role substage after database DROP", async () => {
  const client = fixtureClient("DROP ROLE");
  await assert.rejects(
    removeFixture(identity, database, role, { client, stage: step }),
    (error) => error.context?.stage === "fixture_teardown_drop_role" &&
      error.code === "SQLSTATE_42501",
  );
  assert.ok(client.calls.some((statement) => statement.startsWith("DROP DATABASE")));
  assert.equal(client.calls.at(-1), "disconnect");
});

test("changed control identity denies destruction before either DROP", async () => {
  const client = fixtureClient();
  const originalQuery = client.query.bind(client);
  client.query = async (sql, ...rest) => sql.startsWith("SELECT current_user")
    ? { rows: [{ principal: "unexpected", db: "valet" }] }
    : originalQuery(sql, ...rest);
  await assert.rejects(removeFixture(identity, database, role, { client, stage: step }),
    (error) => error.context?.stage === "fixture_teardown_db_identity");
  assert.ok(!client.calls.some((sql) => sql.startsWith("DROP")));
});
