// Intercept the *real* quarantined PG17 Client after its server-side statement.
// A thrown transport error must never be mistaken for a committed SQL result.
import type { Client } from "pg";

export type HistoricalPgFault =
  | "AFTER_CHILD" | "AFTER_RECEIPT" | "COMMIT_ACK_LOST";

export function interceptHistoricalPg(
  client: Client, fault?: HistoricalPgFault,
) {
  let injected = false;
  let queryCount = 0;
  const connection = new Proxy(client, {
    get(target, property) {
      if (property !== "query") {
        const value = Reflect.get(target, property, target);
        return typeof value === "function" ? value.bind(target) : value;
      }
      return async (sql: string, values?: unknown[]) => {
        // Dispatch to PostgreSQL first. For COMMIT_ACK_LOST the server already
        // committed; for both UPDATE faults the real transaction is still open.
        const result = values === undefined
          ? await target.query(sql) : await target.query(sql, values);
        queryCount++;
        const statement = sql.trim();
        const trigger = (fault === "AFTER_CHILD" &&
            statement.startsWith("UPDATE public.guest_rating_comments")) ||
          (fault === "AFTER_RECEIPT" &&
            statement.startsWith("UPDATE public.guest_rating_comment_privacy_commands")) ||
          (fault === "COMMIT_ACK_LOST" && statement === "COMMIT");
        if (trigger && !injected) {
          injected = true;
          throw Error("Simulated lost PostgreSQL response after " + fault);
        }
        return result;
      };
    },
  });
  return { connection, wasInjected: () => injected, queryCount: () => queryCount };
}
