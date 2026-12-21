// A message is held for one of two reasons: a person must look at every AI message
// (the normal case), or a check found a problem with this draft. The API writes the
// reason as text only, so these two markers must match apps/api messageApproval.ts and
// sequenceHandlers.ts. Flagged drafts are never approved in bulk.
export function isFlaggedHold(reason?: string | null): boolean {
    if (!reason) return false;
    return reason.startsWith("Held before sending") || reason.includes("not in the lead or campaign data");
}
