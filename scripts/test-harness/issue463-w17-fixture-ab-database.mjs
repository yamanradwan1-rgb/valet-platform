// SQL operations are restricted to uniquely generated databases and roles
// on the checked owner-attested disposable W17 PostgreSQL 17 container.
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const { Client } = createRequire(join(root, "packages/database/package.json"))("pg");

export function dbUrl(identity, database, user, password) {
  const uri = new URL(`postgresql://127.0.0.1:${identity.port}/${database}`);
  uri.username = user;
  uri.password = password;
  return uri.toString();
}

export async function verifyMigrationHistory(url, expected, database) {
  const client = new Client({ connectionString: url, connectionTimeoutMillis: 5000 });
  await client.connect();
  try {
    const identity = await client.query(`SELECT current_database() AS db,
      current_user AS principal,current_setting('server_version_num')::integer AS version,
      pg_get_userbyid(d.datdba) AS owner
      FROM pg_database AS d WHERE d.datname=current_database()`);
    if (identity.rows.length !== 1 || identity.rows[0].db !== database ||
        identity.rows[0].principal !== "valet" ||
        identity.rows[0].owner !== "valet" ||
        identity.rows[0].version < 170000 ||
        identity.rows[0].version >= 180000) {
      throw new Error("Fixture migrator/owner/PG17 identity differs.");
    }
    const { rows } = await client.query(
      `SELECT migration_name,checksum,finished_at,rolled_back_at
       FROM public._prisma_migrations ORDER BY migration_name`);
    if (rows.length !== expected.size || rows.some((row) =>
      expected.get(row.migration_name) !== row.checksum ||
      !row.finished_at || row.rolled_back_at !== null)) {
      throw new Error("Official Prisma migration history/checksums differ.");
    }
    return rows.length;
  } finally { await client.end(); }
}

export async function removeFixture(identity, database, runtimeRole, options = {}) {
  const suffix = `[1-8]`;
  const prefix = identity?.prefix;
  if (!/^[a-f0-9]{12}$/u.test(prefix ?? "") ||
      !new RegExp(`^w17_ab_${prefix}_${suffix}$`, "u").test(database) ||
      !new RegExp(`^w17_ab_role_${prefix}_${suffix}$`, "u").test(runtimeRole)) {
    throw new Error("A/B teardown refused an unowned fixture name.");
  }
  const base = dbUrl(identity, "valet", "valet", identity.migratorSecret);
  const client = options.client ?? new Client({ connectionString: base });
  const step = options.stage ?? (async (_name, action) => action());
  let problem;
  try {
    await step("fixture_teardown_connect", () => client.connect());
    const databasePresent = await step("fixture_teardown_db_identity", async () => {
      const control = await client.query(
        "SELECT current_user AS principal,current_database() AS db");
      if (control.rows.length !== 1 ||
          control.rows[0].principal !== "valet" ||
          control.rows[0].db !== "valet") {
        throw new Error("A/B teardown control database/principal changed.");
      }
      const { rows } = await client.query(
        `SELECT pg_get_userbyid(datdba) AS owner
         FROM pg_database WHERE datname=$1`, [database]);
      if (rows.length > 1 || (rows[0] && rows[0].owner !== "valet")) {
        throw new Error("Owned fixture database identity cannot be confirmed.");
      }
      return rows.length === 1;
    });
    if (databasePresent) {
      await step("fixture_teardown_drop_db", () =>
        client.query(`DROP DATABASE "${database}" WITH (FORCE)`));
    }
    const rolePresent = await step("fixture_teardown_role_identity", async () => {
      const role = await client.query(
        "SELECT rolcanlogin,rolsuper FROM pg_roles WHERE rolname=$1", [runtimeRole]);
      if (role.rows.length > 1 || role.rows[0]?.rolsuper === true ||
          (role.rows[0] && role.rows[0].rolcanlogin !== true)) {
        throw new Error("Owned fixture runtime role identity cannot be confirmed.");
      }
      return role.rows.length === 1;
    });
    if (rolePresent) {
      await step("fixture_teardown_drop_role", () =>
        client.query(`DROP ROLE "${runtimeRole}"`));
    }
  } catch (error) {
    problem = error;
  } finally {
    try { await step("fixture_teardown_disconnect", () => client.end()); }
    catch (error) { problem ??= error; }
  }
  if (problem) throw problem;
}
