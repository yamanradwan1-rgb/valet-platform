// Explicit allowlist: never format raw thrown errors, SQL, stdout, stderr or URLs.
import { summarizePartialFixtureTimings } from "./issue463-w17-fixture-ab-plan.mjs";
export const W17_AB_STAGES = Object.freeze([
  "source_preflight",
  "snapshot_archive",
  "snapshot_extract",
  "snapshot_baseline_archive",
  "snapshot_baseline_extract",
  "snapshot_dependencies",
  "snapshot_inventory",
  "docker_preflight",
  "docker_launch",
  "cluster_identity",
  "roles_bootstrap",
  "fixture_identity",
  "fixture_create",
  "fixture_migrate",
  "fixture_history",
  "fixture_s04_proof_key",
  "fixture_provision",
  "fixture_teardown",
  "fixture_teardown_connect",
  "fixture_teardown_db_identity",
  "fixture_teardown_drop_db",
  "fixture_teardown_role_identity",
  "fixture_teardown_drop_role",
  "fixture_teardown_disconnect",
  "container_cleanup",
  "scratch_cleanup",
  "final_receipt",
]);

const stages = new Set(W17_AB_STAGES);
const arms = new Set(["baseline155", "current157"]);
const nodeCodes = new Set([
  "ENOENT", "EACCES", "EPERM", "EEXIST", "EINVAL", "ENOTDIR",
  "EISDIR", "ENOSPC", "EBUSY", "ECONNREFUSED", "ETIMEDOUT",
  "EADDRINUSE", "EPIPE", "ERR_INVALID_ARG_TYPE",
]);
const safeExit = (value) =>
  Number.isInteger(value) && value >= 0 && value <= 255 ? value : null;

export function abContext(stage, arm = null, index = null) {
  if (!stages.has(stage) || (arm !== null && !arms.has(arm)) ||
      (index !== null && (!Number.isInteger(index) || index < 1 || index > 8))) {
    throw new Error("Unrecognized A/B structural stage.");
  }
  return { stage, arm, index };
}

export class AbStageFailure extends Error {
  constructor(context, code, exitCode = null) {
    super("A/B structural stage failure");
    this.name = "AbStageFailure";
    this.context = abContext(context.stage, context.arm, context.index);
    this.code = code;
    this.exitCode = safeExit(exitCode);
  }
}

export function abFailure(error, context) {
  if (error instanceof AbStageFailure) return error;
  const source = error && typeof error === "object" ? error : {};
  let code = "INVARIANT";
  if (source.code === "AB_INTERRUPTED") code = "INTERRUPTED";
  else if (source.code === "AB_CHILD_TIMEOUT") code = "CHILD_TIMEOUT";
  else if (source.code === "AB_CHILD_OUTPUT_LIMIT") code = "CHILD_OUTPUT_LIMIT";
  else if (source.code === "AB_CHILD_EXIT") code = "CHILD_EXIT";
  else if (typeof source.code === "string" && nodeCodes.has(source.code))
    code = "OS_" + source.code;
  else if (typeof source.code === "string" && /^[0-9A-Z]{5}$/u.test(source.code))
    code = "SQLSTATE_" + source.code;
  // Never inspect source.message, toString(), stack, cause, stdout or stderr.
  return new AbStageFailure(context, code, source.exitCode);
}

export function abReceipt(error, cleanup, completed = []) {
  if (!(error instanceof AbStageFailure) ||
      !["VERIFIED", "UNVERIFIED", "NOT_ALLOCATED"].includes(cleanup?.container) ||
      !["VERIFIED", "UNVERIFIED", "NOT_CREATED"].includes(cleanup?.scratch)) {
    throw new Error("Unsafe A/B diagnostic receipt arguments.");
  }
  const partialTimings = summarizePartialFixtureTimings(completed);
  return {
    result: "FAIL",
    ...error.context,
    code: error.code,
    exitCode: error.exitCode,
    cleanup: { container: cleanup.container, scratch: cleanup.scratch },
    completed: completed.map(({ arm, index, migrations }) => ({
      arm: arms.has(arm) ? arm : null,
      index: Number.isInteger(index) && index >= 1 && index <= 8 ? index : null,
      migrations: migrations === 155 || migrations === 157 ? migrations : null,
    })),
    ...(partialTimings ? { partialTimings } : {}),
  };
}
