import { isDoNotContactStatus } from "@/lib/leadOptOut";

const KEPT_ON_BOUNCE = new Set(["replied", "meeting_booked"]);

// What a bounce writes to the lead's status (undefined leaves it). An opt-out, a reply or a booked meeting ends
// sequences on every channel and STOPPED only ends email, so a late bounce must not replace one.
export function statusAfterBounce(current?: string | null) {
    const kept = isDoNotContactStatus(current) || KEPT_ON_BOUNCE.has((current ?? "").trim().toLowerCase());
    return kept ? undefined : "STOPPED";
}
