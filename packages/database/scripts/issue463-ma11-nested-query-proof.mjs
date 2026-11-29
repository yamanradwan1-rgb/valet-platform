// Test-only: actual P5 nested plans from one exclusively owned PG17 tmpfs.
// No production GUC, grants, privileges, logs or credentials are exported.
import assert from "node:assert/strict";
import { setTimeout as pause } from "node:timers/promises";
import {
  extractOwnedP5NestedPlans,
} from "../../../scripts/test-harness/issue463-w17-ma11-nested-structural.mjs";

export const MA11_ROLE_GUCS = Object.freeze([
  ["auto_explain.log_min_duration", "0"],
  ["auto_explain.log_parameter_max_length", "0"],
  ["auto_explain.log_analyze", "on"],
  ["auto_explain.log_buffers", "on"],
  ["auto_explain.log_timing", "on"],
  ["auto_explain.log_nested_statements", "on"],
  ["auto_explain.log_format", "json"],
  ["auto_explain.sample_rate", "1"],
]);
const runtimeRole = "issue463_p7_runtime";
const maxRawBytes = 1_500_000;

export function assertOwnedMa11AdminUrl(env) {
  if (env.ISSUE463_MA11_QUERY_PROOF !== "ENABLE_OWNED_NESTED" ||
      env.NODE_ENV !== "test" || env.CI !== undefined ||
      env.GITHUB_ACTIONS !== undefined) {
    throw new Error("MA11 nested query proof is not owned test-only.");
  }
  const admin = new URL(env.ISSUE463_MA11_ADMIN_DATABASE_URL ?? "");
  const ordinary = new URL(env.DATABASE_URL ?? "");
  const db = env.RATING_FEEDBACK_ATTESTED_DATABASE;
  if (!/^issue463_p7_[a-f0-9]{12}$/u.test(db ?? "") ||
      admin.username !== "postgres" || ordinary.username !== runtimeRole ||
      !admin.password || !ordinary.password ||
      admin.password === ordinary.password ||
      admin.protocol !== "postgresql:" || ordinary.protocol !== "postgresql:" ||
      admin.hostname !== "127.0.0.1" || ordinary.hostname !== "127.0.0.1" ||
      admin.port !== ordinary.port ||
      admin.pathname !== "/" + db || ordinary.pathname !== "/" + db ||
      admin.search || admin.hash || ordinary.search || ordinary.hash) {
    throw new Error("MA11 nested admin endpoint is not the exact owned target.");
  }
  return db;
}

async function assertServerIsolation(admin, env, db) {
  const { rows } = await admin.query(
    `SELECT current_user AS principal, current_database() AS db,
      (pg_control_system()).system_identifier::text AS system_id`);
  if (rows.length !== 1 || rows[0].principal !== "postgres" ||
      rows[0].db !== db ||
      rows[0].system_id !== env.RATING_FEEDBACK_ATTESTED_SYSTEM_IDENTIFIER) {
    throw new Error("MA11 owned superuser control identity differs.");
  }
  const settings = (await admin.query(
    `SELECT name,setting FROM pg_settings WHERE name=ANY($1::text[])`,
    [[
      "logging_collector", "log_destination", "log_directory",
      "log_statement", "log_min_error_statement", "log_parameter_max_length",
      "log_parameter_max_length_on_error", "shared_preload_libraries",
      "auto_explain.log_min_duration", "auto_explain.log_parameter_max_length",
    ]],
  )).rows;
  const found = Object.fromEntries(settings.map(({ name, setting }) => [name, setting]));
  for (const [name, value] of [
    ["logging_collector", "on"], ["log_destination", "jsonlog"],
    ["log_directory", "ma11_nested_logs"], ["log_statement", "none"],
    ["log_min_error_statement", "panic"], ["log_parameter_max_length", "0"],
    ["log_parameter_max_length_on_error", "0"],
    ["shared_preload_libraries", "auto_explain"],
    ["auto_explain.log_min_duration", "-1"],
    ["auto_explain.log_parameter_max_length", "0"],
  ]) {
    if (found[name] !== value) {
      throw new Error("MA11 nested logging security precondition unavailable.");
    }
  }
  const role = (await admin.query(
    "SELECT rolsuper,rolcanlogin,rolcreaterole,rolbypassrls FROM pg_roles WHERE rolname=$1",
    [runtimeRole],
  )).rows;
  if (role.length !== 1 || role[0].rolsuper || !role[0].rolcanlogin ||
      role[0].rolcreaterole || role[0].rolbypassrls) {
    throw new Error("MA11 nested profiling cannot broaden runtime role.");
  }
  const logs = (await admin.query("SELECT pg_current_logfile('jsonlog') AS path")).rows;
  if (logs.length !== 1 ||
      logs[0].path !== "ma11_nested_logs/ma11_nested.json") {
    throw new Error("MA11 nested log is not isolated to PGDATA tmpfs.");
  }
  return logs[0].path;
}

async function logSize(admin, path) {
  const { rows } = await admin.query(
    "SELECT (pg_stat_file($1)).size::bigint AS bytes", [path]);
  const bytes = Number(rows[0]?.bytes);
  if (!Number.isSafeInteger(bytes) || bytes < 0 || bytes > maxRawBytes) {
    throw new Error("MA11 nested ephemeral JSON log exceeded bound.");
  }
  return bytes;
}

const roleGucSql = (db, name, value) =>
  `ALTER ROLE ${runtimeRole} IN DATABASE ${db} SET ${name} TO '${value}'`;
const roleResetSql = (db, name) =>
  `ALTER ROLE ${runtimeRole} IN DATABASE ${db} RESET ${name}`;

async function probeScope(pg, env, scope, sql, args) {
  const app = "issue463_ma11_nested_" + scope;
  const client = new pg.Client({
    connectionString: env.DATABASE_URL, application_name: app,
    connectionTimeoutMillis: 5000,
  });
  try {
    await client.connect();
    const { rows } = await client.query(
      `SELECT pg_backend_pid() AS pid,current_user AS principal,
         current_database() AS db,
         current_setting('auto_explain.log_min_duration') AS min_duration,
         current_setting('auto_explain.log_parameter_max_length') AS max_parameter,
         current_setting('auto_explain.log_nested_statements') AS nested,
         current_setting('auto_explain.log_analyze') AS analyze,
         current_setting('auto_explain.log_buffers') AS buffers,
         current_setting('auto_explain.log_timing') AS timing,
         current_setting('auto_explain.log_format') AS format,
         current_setting('auto_explain.sample_rate') AS sample_rate`);
    const one = rows[0];
    if (rows.length !== 1 || one.principal !== runtimeRole ||
        one.db !== env.RATING_FEEDBACK_ATTESTED_DATABASE ||
        one.min_duration !== "0" || one.max_parameter !== "0" ||
        one.nested !== "on" || one.analyze !== "on" ||
        one.buffers !== "on" || one.timing !== "on" ||
        one.format !== "json" || Number(one.sample_rate) !== 1 ||
        !Number.isInteger(one.pid)) {
      throw new Error("MA11 nested settings not effective in runtime session.");
    }
    const result = (await client.query(sql, args)).rows[0]?.value;
    assert.equal(result?.recentRatings?.length, 4,
      "MA11 actual nested probe must retain four recent ratings");
    assert.equal(result.recentRatings.filter(row => row.comment !== null).length, 4,
      "MA11 nested probe must preserve four visible comments");
    return { scope, pid: one.pid, app, db: one.db };
  } finally {
    await client.end();
  }
}

export async function captureOwnedMa11NestedPlans({ pg, env, newSql, ca, lm }) {
  const db = assertOwnedMa11AdminUrl(env);
  const admin = new pg.Client({
    connectionString: env.ISSUE463_MA11_ADMIN_DATABASE_URL,
    connectionTimeoutMillis: 5000,
  });
  let configured = 0, error, evidence;
  try {
    await admin.connect();
    const path = await assertServerIsolation(admin, env, db);
    const offset = await logSize(admin, path);
    for (const [name, value] of MA11_ROLE_GUCS) {
      await admin.query(roleGucSql(db, name, value));
      configured++;
    }
    const witnesses = [
      await probeScope(pg, env, "CA", newSql, ca),
      await probeScope(pg, env, "LM", newSql, lm),
    ];
    for (let attempt = 0; attempt < 7; attempt++) {
      await pause(120);
      const end = await logSize(admin, path);
      if (end <= offset || end - offset > maxRawBytes) continue;
      // Raw log bytes remain only in process memory and inside owned PGDATA
      // tmpfs. Never write them to host files, stdout, stderr or evidence.
      const data = (await admin.query(
        "SELECT pg_read_file($1,$2::bigint,$3::bigint) AS data",
        [path, offset, end - offset],
      )).rows[0]?.data;
      try {
        evidence = extractOwnedP5NestedPlans(data, witnesses);
        break;
      } catch {
        if (attempt === 6) throw new Error("MA11 actual nested plan not proven.");
      }
    }
    if (!evidence) {
      throw new Error("MA11 nested query capture did not produce bounded logs.");
    }
  } catch (failure) {
    error = failure;
  } finally {
    try {
      // Superuser-issued role defaults affect only disposable future sessions.
      // Preserve the original runtime role grants and attributes unchanged.
      for (let i = configured - 1; i >= 0; i--) {
        await admin.query(roleResetSql(db, MA11_ROLE_GUCS[i][0]));
      }
    } catch (resetFailure) {
      error ??= resetFailure;
    }
    try { await admin.end(); } catch (closeFailure) { error ??= closeFailure; }
  }
  if (error) throw error;
  if (!evidence) throw new Error("MA11 nested control failed without a structural result.");
  return evidence;
}
