import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { rememberSignupWebsite, signupWebsite } from "./signupWebsite";

describe("signup website", () => {
    beforeEach(() => {
        const kept = new Map<string, string>();
        vi.stubGlobal("localStorage", { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => kept.set(k, v) });
    });
    afterEach(() => vi.unstubAllGlobals());

    it("keeps the website from the homepage for setup", () => {
        expect(signupWebsite()).toBe("");
        rememberSignupWebsite("  yourcompany.com ");
        rememberSignupWebsite("   ");
        expect(signupWebsite()).toBe("yourcompany.com");
        rememberSignupWebsite("a".repeat(400));
        expect(signupWebsite()).toHaveLength(253);
    });

    it("does nothing when storage is unavailable", () => {
        vi.stubGlobal("localStorage", { getItem() { throw new Error("blocked"); }, setItem() { throw new Error("blocked"); } });
        expect(() => rememberSignupWebsite("yourcompany.com")).not.toThrow();
        expect(signupWebsite()).toBe("");
    });
});
