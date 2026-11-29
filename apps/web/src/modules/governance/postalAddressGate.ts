// Marketing email needs the sender's postal address in the footer. Behind the team flag
// sendSafety.REQUIRE_POSTAL_ADDRESS (default off): when on and the team has no address, marketing
// sends wait and are retried every 30 minutes until the address is added. Transactional mail is exempt.

export const POSTAL_ADDRESS_RETRY_MS = 30 * 60_000;

export function postalAddressRequired(sendSafety: unknown): boolean {
    return !!sendSafety && typeof sendSafety === "object" && (sendSafety as Record<string, unknown>)["REQUIRE_POSTAL_ADDRESS"] === true;
}

export function missingRequiredPostalAddress(team: { sendSafety?: unknown; mailingAddress?: string | null } | null | undefined): boolean {
    return !!team && postalAddressRequired(team.sendSafety) && !team.mailingAddress?.trim();
}
