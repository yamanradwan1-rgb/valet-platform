import { Issue463PrivatePersistenceError } from "./issue463-browser-private-persistence";

type DashboardStage =
  | "CONTEXT"
  | "ROUTE"
  | "LOGIN"
  | "ORGANIZATION"
  | "LOCATION"
  | "FEEDBACK"
  | "COMMENT_DISCLOSURE"
  | "PERSISTENCE"
  | "VISUAL";

/**
 * Only fixed stage/category labels are observable. Never propagate Playwright
 * error text, page URL, DOM content, stack or captured browser storage.
 */
export function issue463DashboardDiagnostic() {
  let stage: DashboardStage = "CONTEXT";
  return {
    mark(next: DashboardStage): void {
      stage = next;
      console.info("P7_MILESTONE DASHBOARD_STAGE_" + stage);
    },
    failure(error: unknown): Error {
      if (error instanceof Issue463PrivatePersistenceError) {
        return new Error(
          "P7_DASHBOARD_FAILURE stage=" + stage +
          " category=SEC01 code=" + error.probeCode,
        );
      }
      const kind = error instanceof Error ? error.name : "";
      const category =
        kind === "TimeoutError" ? "TIMEOUT" :
        kind === "AssertionError" ? "ASSERTION" :
        kind === "TypeError" ? "TYPE_ERROR" :
        kind === "ReferenceError" ? "REFERENCE_ERROR" : "OTHER";
      return new Error(
        "P7_DASHBOARD_FAILURE stage=" + stage + " category=" + category,
      );
    },
  };
}
