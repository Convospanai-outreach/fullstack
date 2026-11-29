import { describe, expect, it } from "vitest";
import { missingRequiredPostalAddress, postalAddressRequired } from "./postalAddressGate";

describe("postal address gate", () => {
    it("is off unless the team flag is exactly true", () => {
        expect(postalAddressRequired(null)).toBe(false);
        expect(postalAddressRequired({})).toBe(false);
        expect(postalAddressRequired({ REQUIRE_POSTAL_ADDRESS: "true" })).toBe(false);
        expect(postalAddressRequired({ REQUIRE_POSTAL_ADDRESS: true })).toBe(true);
    });

    it("reports a missing address only when the flag is on", () => {
        const on = { REQUIRE_POSTAL_ADDRESS: true };
        expect(missingRequiredPostalAddress({ sendSafety: on, mailingAddress: null })).toBe(true);
        expect(missingRequiredPostalAddress({ sendSafety: on, mailingAddress: "  " })).toBe(true);
        expect(missingRequiredPostalAddress({ sendSafety: on, mailingAddress: "1 Main St" })).toBe(false);
        expect(missingRequiredPostalAddress({ sendSafety: {}, mailingAddress: null })).toBe(false);
        expect(missingRequiredPostalAddress(null)).toBe(false);
    });
});
