import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { forgetSignupWebsite, rememberSignupWebsite, signupWebsite } from "./signupWebsite";

const DAY = 24 * 60 * 60 * 1000;
let kept: Map<string, string>;

describe("signup website", () => {
    beforeEach(() => {
        kept = new Map<string, string>();
        vi.stubGlobal("localStorage", {
            getItem: (k: string) => kept.get(k) ?? null,
            setItem: (k: string, v: string) => kept.set(k, v),
            removeItem: (k: string) => kept.delete(k),
        });
    });
    afterEach(() => {
        vi.unstubAllGlobals();
        vi.useRealTimers();
    });

    it("keeps the website from the homepage for setup", () => {
        expect(signupWebsite()).toBe("");
        rememberSignupWebsite("  yourcompany.com ");
        expect(signupWebsite()).toBe("yourcompany.com");
        rememberSignupWebsite("a".repeat(400));
        expect(signupWebsite()).toHaveLength(253);
    });

    it("clears it for a signup without a website, and once setup has saved it", () => {
        rememberSignupWebsite("first-company.com");
        rememberSignupWebsite("   ");
        expect(signupWebsite()).toBe("");
        expect(kept.size).toBe(0);

        rememberSignupWebsite("first-company.com");
        forgetSignupWebsite();
        expect(signupWebsite()).toBe("");
    });

    it("ignores a website kept for more than a day, or in an unknown shape", () => {
        vi.useFakeTimers();
        vi.setSystemTime(new Date("2026-12-02T09:00:00Z"));
        rememberSignupWebsite("yourcompany.com");
        vi.setSystemTime(Date.now() + DAY - 1000);
        expect(signupWebsite()).toBe("yourcompany.com");
        vi.setSystemTime(Date.now() + 2000);
        expect(signupWebsite()).toBe("");

        kept.set("cmf.signupWebsite", "old-format.com");
        expect(signupWebsite()).toBe("");
    });

    it("does nothing when storage is unavailable", () => {
        const blocked = () => { throw new Error("blocked"); };
        vi.stubGlobal("localStorage", { getItem: blocked, setItem: blocked, removeItem: blocked });
        expect(() => rememberSignupWebsite("yourcompany.com")).not.toThrow();
        expect(() => forgetSignupWebsite()).not.toThrow();
        expect(signupWebsite()).toBe("");
    });
});
