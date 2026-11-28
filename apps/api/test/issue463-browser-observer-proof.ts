import { expect, vi } from "vitest";

import type { OperationObserver } from "../src/common/observability/operation-observability";

/**
 * Observe the real AppModule ConsoleOperationObserver, without publishing,
 * storing or printing raw log lines. This is not a production logger/trace audit.
 */
export async function verifyIssue463MountedObserverPrivacy(
  observer: OperationObserver,
  privateText: string,
  run: () => Promise<void>,
): Promise<void> {
  const logger = (observer as unknown as {
    logger?: { log: (message: string) => void };
  }).logger;
  if (!logger || typeof logger.log !== "function") {
    throw new Error("Issue463 actual mounted operation observer unavailable.");
  }
  const counts = { total: 0, operation: 0, guestMetric: 0 };
  let unsafe = false;
  const spy = vi.spyOn(logger, "log").mockImplementation((message: unknown) => {
    counts.total++;
    if (counts.total > 128 || typeof message !== "string") {
      unsafe = true;
      return;
    }
    if (message.includes(privateText)) unsafe = true;
    if (message.startsWith("OPERATION operation=GUEST_RATING_SUBMIT ")) {
      counts.operation++;
    }
    if (message.startsWith("GUEST_OPERATION_METRIC operation=GUEST_RATING_SUBMIT ")) {
      counts.guestMetric++;
    }
  });
  try {
    await run();
  } finally {
    spy.mockRestore();
  }
  // Boolean/count-only failures cannot accidentally include private log text.
  expect(unsafe).toBe(false);
  expect(counts.total).toBeLessThanOrEqual(128);
  expect(counts.operation).toBeGreaterThan(0);
  expect(counts.guestMetric).toBeGreaterThan(0);
}
