import { describe, expect, it, vi } from "vitest";

import { Issue463PrivatePersistenceError } from "./issue463-browser-private-persistence";
import { issue463DashboardDiagnostic } from "./issue463-dashboard-diagnostic";

describe("Issue463 P7 safe Dashboard failure diagnosis", () => {
  it("reports only fixed stages and categories; no error body or URL", () => {
    const log = vi.spyOn(console, "info").mockImplementation(() => undefined);
    try {
      const tracker = issue463DashboardDiagnostic();
      tracker.mark("LOGIN");
      const privateError = new Error("Unexpected URL /analytics?comment=PRIVATE_SENTINEL");
      const diagnostic = tracker.failure(privateError);
      expect(diagnostic.message).toBe(
        "P7_DASHBOARD_FAILURE stage=LOGIN category=OTHER",
      );
      expect(diagnostic.message).not.toContain("PRIVATE_SENTINEL");
      expect(diagnostic).not.toHaveProperty("cause");
      tracker.mark("PERSISTENCE");
      const probe = tracker.failure(
        new Issue463PrivatePersistenceError("PRIVATE_CACHE_BODY"),
      );
      expect(probe.message).toBe(
        "P7_DASHBOARD_FAILURE stage=PERSISTENCE category=SEC01 code=PRIVATE_CACHE_BODY",
      );
      expect(log.mock.calls.map((call) => call[0])).toEqual([
        "P7_MILESTONE DASHBOARD_STAGE_LOGIN",
        "P7_MILESTONE DASHBOARD_STAGE_PERSISTENCE",
      ]);
    } finally {
      log.mockRestore();
    }
  });
});
