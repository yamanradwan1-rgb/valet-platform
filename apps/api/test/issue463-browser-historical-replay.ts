// Isolated P7 recovery demonstrator. NOT an API runtime route or production tool.
// The independent signed ledger must prove an already-COMMITTED ERASE; this does
// not execute or extend an expired approval through the normal E routine.
import type { Client } from "pg";
import { prepareQuarantinedRestore } from "../src/modules/guest-access/rating-disposition-ledger-restore";
import type { HistoricalCommittedErasure } from "../src/modules/guest-access/rating-disposition-ledger-restore-history";
import type {
  DispositionLedgerStore, LedgerCheckpointAuthenticator, TrustedLedgerAnchor,
} from "../src/modules/guest-access/rating-disposition-ledger-types";

interface RecoveredCommand {
  approval_id: string;
  organization_id: string;
  location_id: string;
  visit_id: string;
  case_id: string;
  action: string;
  approved_by: string;
  approved_at: Date;
  valid_until: Date;
  completed_at: Date | null;
  executed_by: string | null;
  outcome: string | null;
}
interface RecoveredChild {
  state: string; erased_at: Date | null;
  hold_case_id: string | null; erase_pending: boolean;
}
interface RecoveredVisit { id: string; completed_at: Date }
type Result = "APPLIED" | "ALREADY" | "UNKNOWN";
const exact = (a: HistoricalCommittedErasure, b: HistoricalCommittedErasure) =>
  Object.keys(a).length === Object.keys(b).length &&
  (Object.keys(a) as (keyof HistoricalCommittedErasure)[])
    .every(key=>a[key]===b[key]);
const roleM = "issue463_p7_migrator";
const roleP = "vaylet_rating_feedback_privacy_owner";
const roleA = "vaylet_rating_feedback_privacy_approver";
const roleE = "vaylet_rating_feedback_privacy_executor";

export interface QuarantinedReplayDependencies {
  /** No application/guest/runtime admission, exact attested restored DB only. */
  readonly assertQuarantined: () => Promise<void>;
  /** The *only* SQL connection; authenticated as isolated migrator M. */
  readonly migration: Client;
  readonly store: DispositionLedgerStore;
  readonly verifier: Pick<LedgerCheckpointAuthenticator, "verify">;
  readonly anchor: TrustedLedgerAnchor;
}

/** No direct SQL capability is ever returned to the ordinary application. */
export function createIsolatedHistoricalErasureReplay(
  dependencies: QuarantinedReplayDependencies,
) {
  const { assertQuarantined, migration, store, verifier, anchor } = dependencies;
  return async (committed: HistoricalCommittedErasure | null): Promise<Result> => {
    if (!committed || committed.action !== "ERASE" ||
        committed.outcome !== "ERASED" ||
        committed.approvedBy !== roleA || committed.executedBy !== roleE ||
        !(committed.approvedAt <= committed.executedAt &&
          committed.executedAt < committed.validUntil)) return "UNKNOWN";
    let inTransaction = false;
    try {
      // Re-verify independent signature, complete chain and witness on EACH
      // invocation. A caller-created receipt object never grants this command.
      const plan=await prepareQuarantinedRestore(store,verifier,anchor);
      if (!plan.historicalErases.some(item=>item !== null && exact(item,committed)))
        return "UNKNOWN";
      await assertQuarantined();
      const id=await migration.query<{login:string;role:string;now:Date}>(`
        SELECT session_user AS login,current_user AS role,clock_timestamp() AS now`);
      if (id.rows.length!==1 || id.rows[0]?.login!==roleM ||
          id.rows[0].role!==roleM ||
          committed.executedAt>id.rows[0].now.toISOString())
        return "UNKNOWN";
      await migration.query("BEGIN ISOLATION LEVEL READ COMMITTED");
      inTransaction = true;
      await migration.query("SET LOCAL lock_timeout='1500ms'");
      await migration.query("SET LOCAL statement_timeout='5000ms'");
      const args=[committed.approvalId,committed.organizationId,
        committed.locationId,committed.visitId,committed.caseId];
      // W2 P does NOT have SELECT(approved_at). The independently attested
      // quarantined M inspector must read & lock the original timestamp in
      // this SAME XID before dropping to P-only write authority.
      const approval=await migration.query<RecoveredCommand>(`SELECT
          approval_id,organization_id,location_id,visit_id,case_id,action,
          approved_by,approved_at,valid_until,completed_at,executed_by,outcome
        FROM public.guest_rating_comment_privacy_commands
        WHERE approval_id=$1 AND organization_id=$2 AND location_id=$3
          AND visit_id=$4 AND case_id=$5 FOR UPDATE NOWAIT`,args);
      if (approval.rows.length!==1) throw Error("approval missing");
      const command=approval.rows[0]!;
      if (command.action!=="ERASE" ||
          command.approved_by!==committed.approvedBy ||
          command.approved_at.toISOString()!==committed.approvedAt ||
          command.valid_until.toISOString()!==committed.validUntil)
        throw Error("approval differs from signed original");
      // Existing W2 SET-only membership, no grant/migration or E expiry bypass.
      await migration.query("SET LOCAL ROLE " + roleP);
      const principal=await migration.query<{login:string;role:string}>(`
        SELECT session_user AS login,current_user AS role`);
      if (principal.rows[0]?.login!==roleM || principal.rows[0].role!==roleP)
        throw Error("not the P-only quarantined role");
      // Exactly W2 lock order retained: command (M locked, same XID) ->
      // completed visit -> child. P cannot select original approved_at.
      const visit=await migration.query<RecoveredVisit>(`SELECT id,completed_at
        FROM public.valet_sessions WHERE id=$1 AND organization_id=$2
          AND location_id=$3 AND state='COMPLETED'
          AND completed_at IS NOT NULL FOR UPDATE NOWAIT`,
      [committed.visitId,committed.organizationId,committed.locationId]);
      if (visit.rows.length!==1) throw Error("original visit missing");
      const child=await migration.query<RecoveredChild>(`SELECT
        state,erased_at,hold_case_id,erase_pending
        FROM public.guest_rating_comments WHERE valet_session_id=$1
          AND organization_id=$2 AND location_id=$3 FOR UPDATE NOWAIT`,
      [committed.visitId,committed.organizationId,committed.locationId]);
      if (child.rows.length!==1) throw Error("original child missing");
      const c=child.rows[0]!;
      const committedBefore=command.completed_at!==null &&
        command.completed_at.toISOString()===committed.executedAt &&
        command.executed_by===committed.executedBy &&
        command.outcome==="ERASED";
      if (committedBefore) {
        if (c.state!=="ERASED" || c.erased_at===null ||
            c.erased_at.toISOString()<committed.approvedAt ||
            c.erased_at.toISOString()>committed.executedAt)
          throw Error("persisted receipt contradicts child");
        await migration.query("COMMIT");
        inTransaction=false;
        await assertQuarantined();
        return "ALREADY";
      }
      if (command.completed_at!==null || command.executed_by!==null ||
          command.outcome!==null || c.state!=="PRESENT" ||
          c.erased_at!==null || c.hold_case_id!==null || c.erase_pending)
        throw Error("not an exact pre-commit original snapshot");
      const erased=await migration.query(`UPDATE public.guest_rating_comments
        SET state='ERASED',comment_text=NULL,erased_at=$1::timestamptz,
          hold_case_id=NULL,erase_pending=false
        WHERE valet_session_id=$2 AND organization_id=$3 AND location_id=$4
          AND state='PRESENT' AND erased_at IS NULL`,
        [committed.executedAt,committed.visitId,
          committed.organizationId,committed.locationId]);
      if (erased.rowCount!==1) throw Error("child changed during replay");
      const sealed=await migration.query(`UPDATE public.guest_rating_comment_privacy_commands
        SET completed_at=$1::timestamptz,executed_by=$2,outcome='ERASED'
        WHERE approval_id=$3 AND organization_id=$4 AND location_id=$5
          AND visit_id=$6 AND case_id=$7 AND completed_at IS NULL
          AND executed_by IS NULL AND outcome IS NULL`,
        [committed.executedAt,committed.executedBy,...args]);
      if (sealed.rowCount!==1) throw Error("original receipt scope changed");
      await migration.query("COMMIT");
      inTransaction=false;
      await assertQuarantined();
      return "APPLIED";
    } catch {
      return "UNKNOWN";
    } finally {
      if(inTransaction) {
        try { await migration.query("ROLLBACK"); }
        catch {
          // Never reuse an indeterminate PostgreSQL transaction. Propagate
          // cleanup failure so quarantine admission remains DENY.
          await migration.end().catch(()=>undefined);
          throw Error("Issue463 historical replay rollback was not verified.");
        }
      }
    }
  };
}
