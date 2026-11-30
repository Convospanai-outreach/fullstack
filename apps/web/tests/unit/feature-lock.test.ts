import { describe, expect, it } from "vitest";
import { featureLock, type FeatureStatus } from "@/lib/featureLock";

const base: FeatureStatus = { key: "whatsapp", built: true, enabled: false };

describe("featureLock", () => {
    it("has no lock for a live feature or an unknown status", () => {
        expect(featureLock({ ...base, enabled: true })).toBeNull();
        expect(featureLock(undefined)).toBeNull();
    });

    it("says an API key is needed, with the reason and next step as the hint", () => {
        const lock = featureLock({
            ...base,
            blocker: "api_key",
            readinessReason: "No WhatsApp Business number is connected yet.",
            recommendedAction: "Connect your WhatsApp Business number in setup.",
        });
        expect(lock).toEqual({
            label: "Needs API key",
            hint: "No WhatsApp Business number is connected yet. Connect your WhatsApp Business number in setup.",
        });
    });

    it("says setup is needed for other blockers, and plain Off otherwise", () => {
        expect(featureLock({ ...base, key: "caller", blocker: "setup" })?.label).toBe("Needs setup");
        expect(featureLock({ ...base, ready: true, blocker: null })?.label).toBe("Off");
        expect(featureLock({ ...base, ready: true })?.hint).toBe("Turn it on in Settings > Features.");
    });

    it("marks a feature switched off for every workspace as unavailable", () => {
        expect(featureLock({ ...base, enabled: true, built: false, disabledByPlatform: true })?.label).toBe("Unavailable");
        expect(featureLock({ ...base, disabledByPlatform: true, blocker: "api_key" })?.label).toBe("Unavailable");
    });
});
