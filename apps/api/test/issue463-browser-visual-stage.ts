/**
 * Fixed-label P7 visual diagnostics. Never print SQL text, driver messages,
 * error causes, URLs, credentials, comment bodies, IDs or browser DOM text.
 */
export type VisualStage =
  | "TENANT_SEED" | "VISIT_INSERTS" | "COHORT_PREPARE" | "COHORT_BEGIN"
  | "COHORT_LABELS" | "COHORT_RATINGS" | "COHORT_COUNTS"
  | "COHORT_RETENTION" | "COHORT_COMMIT"
  | "DASHBOARD_CONTEXT" | "DASHBOARD_INIT" | "DASHBOARD_PAGE"
  | "LOGIN_ROUTE" | "LOGIN_SUBMIT" | "SCOPE_ORGANIZATION"
  | "SCOPE_LOCATION" | "FEEDBACK_INITIAL" | "PERIOD_NAVIGATE"
  | "PERIOD_READY" | "STATE_ASSERTIONS" | "STATE_CAPTURES";

class VisualStageFailure extends Error {
  constructor(stage: VisualStage, code: string) {
    super(`Issue463 visual stage ${stage} failed; sqlstate=${code}`);
    this.name = "VisualStageFailure";
  }
}

export async function visualStage<T>(
  stage: VisualStage, action: () => Promise<T>,
): Promise<T> {
  console.info(`P7_VISUAL_STAGE ${stage} START`);
  try {
    const value = await action();
    console.info(`P7_VISUAL_STAGE ${stage} PASS`);
    return value;
  } catch (error) {
    if (error instanceof VisualStageFailure) throw error;
    const value = typeof error === "object" && error !== null &&
      "code" in error ? error.code : undefined;
    const code = typeof value === "string" && /^[A-Z0-9]{5}$/.test(value)
      ? value : "NONE";
    console.error(`P7_VISUAL_STAGE ${stage} FAIL sqlstate=${code}`);
    throw new VisualStageFailure(stage, code);
  }
}

/** Capture names are finite test-controlled identifiers, never DOM data. */
export async function visualCapture<T>(
  name: string, action: () => Promise<T>,
): Promise<T> {
  if (!/^[a-z0-9-]{1,80}$/.test(name)) {
    throw Error("Issue463 visual capture name is invalid.");
  }
  console.info(`P7_VISUAL_CAPTURE ${name} START`);
  try {
    const value = await action();
    console.info(`P7_VISUAL_CAPTURE ${name} PASS`);
    return value;
  } catch {
    console.error(`P7_VISUAL_CAPTURE ${name} FAIL`);
    throw Error(`Issue463 visual capture ${name} failed.`);
  }
}
