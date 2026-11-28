// Stages only immutable source archives; this module never starts a database.
import { createHash } from "node:crypto";
import {
  existsSync, mkdirSync, readdirSync, readFileSync, rmSync, symlinkSync,
} from "node:fs";
import { join } from "node:path";
import { W17_AB_SOURCES } from "./issue463-w17-fixture-ab-plan.mjs";

export async function materializeSnapshot({ root, scratch, arm, stage, run }) {
  const snapshot = join(scratch, arm);
  await stage("snapshot_extract", () => mkdirSync(snapshot), arm);
  const archive = join(scratch, arm + ".tar");
  // Hold every executable and provisioning source at the current revision.
  // Only the official migration inventory changes in the historical arm.
  await stage("snapshot_archive", () => run(["git", "-C", root, "archive",
    "--format=tar", "--output", archive, W17_AB_SOURCES.current157,
    "package.json", "pnpm-lock.yaml", "pnpm-workspace.yaml",
    "packages/database"]), arm);
  await stage("snapshot_extract", () => run([
    "tar", "-xf", archive, "-C", snapshot,
  ]), arm);
  rmSync(archive);
  if (arm === "baseline155") {
    const historical = join(scratch, "baseline-migrations.tar");
    await stage("snapshot_baseline_archive", () => run([
      "git", "-C", root, "archive", "--format=tar", "--output", historical,
      W17_AB_SOURCES.baseline155, "packages/database/prisma/migrations",
    ]), arm);
    rmSync(join(snapshot, "packages/database/prisma/migrations"),
      { recursive: true, force: true });
    await stage("snapshot_baseline_extract", () => run([
      "tar", "-xf", historical, "-C", snapshot,
    ]), arm);
    rmSync(historical);
  }
  const mainModules = join(root, "node_modules");
  const databaseModules = join(root, "packages/database/node_modules");
  await stage("snapshot_dependencies", () => {
    if (!existsSync(mainModules) || !existsSync(databaseModules)) {
      throw new Error("Pinned local dependency installation missing.");
    }
    symlinkSync(mainModules, join(snapshot, "node_modules"),
      process.platform === "win32" ? "junction" : "dir");
    symlinkSync(databaseModules, join(snapshot, "packages/database/node_modules"),
      process.platform === "win32" ? "junction" : "dir");
  }, arm);
  const inventory = await stage("snapshot_inventory", () => {
    const dirs = readdirSync(join(snapshot, "packages/database/prisma/migrations"),
      { withFileTypes: true }).filter((entry) => entry.isDirectory());
    if (dirs.length !== (arm === "baseline155" ? 155 : 157)) {
      throw new Error("Git archive migration inventory differs from source pin.");
    }
    return new Map(dirs.map((entry) => [
      entry.name, createHash("sha256").update(readFileSync(join(
        snapshot, "packages/database/prisma/migrations",
        entry.name, "migration.sql",
      ))).digest("hex"),
    ]));
  }, arm);
  return { snapshot, inventory };
}
