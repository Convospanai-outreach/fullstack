// A message is held for one of two reasons: a person must look at every AI message
// (the normal case), or a check found a problem with this draft. The API stores
// payload.flagged for the second; the reason text is the fallback for approvals held before
// that flag existed (it must match apps/api messageApproval.ts and sequenceHandlers.ts).
// Flagged drafts are never approved in bulk.
export function isFlaggedHold(reason?: string | null, payload?: unknown): boolean {
    if ((payload as { flagged?: unknown } | null | undefined)?.flagged === true) return true;
    if (!reason) return false;
    return reason.startsWith("Held before sending") || reason.includes("not in the lead or campaign data");
}
