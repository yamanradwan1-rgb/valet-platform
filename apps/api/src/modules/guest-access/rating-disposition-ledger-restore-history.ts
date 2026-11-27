import {
  DispositionLedgerBlocked, type LedgerEvent,
} from "./rating-disposition-ledger-types";

/** Evidence of the historical SQL COMMIT, not permission for new execution. */
export interface HistoricalCommittedErasure {
  readonly organizationId: string;
  readonly locationId: string;
  readonly visitId: string;
  readonly caseId: string;
  readonly approvalId: string;
  readonly commandId: string;
  readonly action: "ERASE";
  readonly approvedBy: string;
  readonly approvedAt: string;
  readonly validUntil: string;
  readonly executedBy: string;
  readonly executedAt: string;
  readonly outcome: "ERASED";
}

/** Only call with events from loadVerifiedLedger's independently witnessed
 * and cryptographically verified complete signed chain. */
export function deriveCommittedHistoricalErasure(
  intent: LedgerEvent & { readonly kind: "INTENT" },
  receipt: LedgerEvent & { readonly kind: "RECEIPT" },
): HistoricalCommittedErasure {
  if (receipt.outcome !== "ERASED" || receipt.action !== "ERASE" ||
      intent.action !== receipt.action ||
      receipt.intentEventId !== intent.eventId ||
      receipt.commandId !== intent.commandId ||
      receipt.approvalId !== intent.approvalId ||
      receipt.organizationId !== intent.organizationId ||
      receipt.locationId !== intent.locationId ||
      receipt.visitId !== intent.visitId ||
      receipt.caseId !== intent.caseId ||
      intent.approvedBy === receipt.executorId ||
      receipt.executedAt < intent.approvedAt ||
      receipt.executedAt >= intent.validUntil ||
      receipt.recordedAt < receipt.executedAt) {
    throw new DispositionLedgerBlocked("UNVERIFIED_SQL_RECEIPT");
  }
  return Object.freeze({
    organizationId: intent.organizationId,
    locationId: intent.locationId,
    visitId: intent.visitId,
    caseId: intent.caseId,
    approvalId: intent.approvalId,
    commandId: intent.commandId,
    action: receipt.action,
    approvedBy: intent.approvedBy,
    approvedAt: intent.approvedAt,
    validUntil: intent.validUntil,
    executedBy: receipt.executorId,
    executedAt: receipt.executedAt,
    outcome: "ERASED",
  });
}
