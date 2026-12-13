// Lead statuses (compared lower-cased) of someone who must not be contacted again: "DNC" is what
// ComplianceGuard writes, "OPT_OUT" unsubscribe and complaint handling, "STOPPED" bounce handling.
const OPTED_OUT_STATUSES = new Set(["dnc", "do_not_contact", "opt_out", "unsubscribed", "bounced", "stopped"]);

// The same list for a Prisma filter (use it with mode: "insensitive").
export const optedOutStatuses = () => [...OPTED_OUT_STATUSES];

export type ContactChannel = "EMAIL" | "WHATSAPP" | "PHONE" | "SOCIAL";

// Email delivery states don't stop these. A channel added later gets the full list until it's named here.
const IGNORES_DELIVERY_STATES: ContactChannel[] = ["WHATSAPP", "PHONE", "SOCIAL"];

// Whether this lead status stops contact (or recording consent) on one channel.
export function isBlockedOnChannel(status: string | null | undefined, channel: ContactChannel): boolean {
    return IGNORES_DELIVERY_STATES.includes(channel) ? isDoNotContactStatus(status) : isOptedOutStatus(status);
}

export function isOptedOutStatus(status: string | null | undefined): boolean {
    return OPTED_OUT_STATUSES.has((status || "").toLowerCase());
}

// Only what the person or the team decided. BOUNCED and STOPPED are email delivery states, so they
// don't stop a message on another channel the person agreed to.
const DO_NOT_CONTACT_STATUSES = new Set(["dnc", "do_not_contact", "opt_out", "unsubscribed"]);

// The same list for a Prisma filter (use it with mode: "insensitive").
export const doNotContactStatuses = () => [...DO_NOT_CONTACT_STATUSES];

export const DO_NOT_CONTACT_MESSAGE = "This lead is marked do not contact.";

export function isDoNotContactStatus(status: string | null | undefined): boolean {
    return DO_NOT_CONTACT_STATUSES.has((status || "").toLowerCase());
}
