/** Official Prisma migrate deploy, restricted to W20's owned disposable PG17. */
import { existsSync, realpathSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { defineConfig } from "prisma/config";

const env = process.env;
const owner = env.ISSUE463_P7_OWNER;
const stage = env.ISSUE463_W20_STAGE_ROOT;
const migrationUrl = env.MIGRATION_DATABASE_URL;
if (env.NODE_ENV !== "test" || env.CI !== undefined ||
    env.ISSUE463_BROWSER_QA !== "I_OWN_DISPOSABLE_463" ||
    !/^[a-f0-9]{32}$/u.test(owner ?? "") ||
    typeof stage !== "string" || typeof migrationUrl !== "string" ||
    !stage.startsWith(resolve(tmpdir())) ||
    !basename(stage).startsWith("issue463-w20-populated-" + owner.slice(0, 12) + "-") ||
    resolve(dirname(stage)) !== resolve(tmpdir()) ||
    !existsSync(stage) || realpathSync(stage) !== resolve(stage)) {
  throw new Error("Issue463 W20 Prisma config requires its exact temporary staging root.");
}
const url = new URL(migrationUrl);
const database = "issue463_p7_" + owner.slice(0, 12);
if (url.protocol !== "postgresql:" || url.hostname !== "127.0.0.1" ||
    !/^[1-9][0-9]{3,4}$/u.test(url.port) ||
    url.username !== "issue463_p7_migrator" || !url.password ||
    url.pathname !== "/" + database || url.search || url.hash ||
    env.RATING_FEEDBACK_ATTESTED_DATABASE !== database ||
    !/^\d{15,20}$/u.test(env.RATING_FEEDBACK_ATTESTED_SYSTEM_IDENTIFIER ?? "")) {
  throw new Error("Issue463 W20 Prisma datasource must be its attested loopback DB.");
}

const schema = join(stage, "prisma", "schema.prisma");
const migrations = join(stage, "prisma", "migrations");
if (!existsSync(schema) || !existsSync(migrations)) {
  throw new Error("Issue463 W20 temporary Prisma staging sources are missing.");
}
export default defineConfig({
  schema,
  migrations: { path: migrations },
  datasource: { url: migrationUrl },
});
