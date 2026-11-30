import { describe, expect, it } from "vitest";
import { resolveReadiness } from "@/lib/hiddenFeaturesReadiness";

// Only the fields these rules read; everything else unconfigured.
function makeContext(overrides: Record<string, any> = {}) {
    return {
        callerCount: 0,
        edgeAvailability: { configured: false, message: "" },
        hasAiProvider: false,
        hasHunter: false,
        hasWhatsApp: false,
        team: { _count: { campaigns: 0, jobs: 0, knowledgeBases: 0, leads: 0, playbooks: 0, scrapingJobs: 0, workflows: 0 } },
        ...overrides,
    } as any;
}

describe("feature readiness blockers (shown as chips on greyed-out menu links)", () => {
    it("WhatsApp is ready once a Business number is connected, and needs a key until then", () => {
        expect(resolveReadiness("whatsapp", makeContext())).toMatchObject({ ready: false, blocker: "api_key" });
        expect(resolveReadiness("whatsapp", makeContext({ hasWhatsApp: true }))).toMatchObject({ ready: true });
        expect(resolveReadiness("whatsapp", makeContext({ hasWhatsApp: true })).blocker).toBeUndefined();
    });

    it("tags missing credentials as api_key and missing setup as setup", () => {
        expect(resolveReadiness("agents", makeContext()).blocker).toBe("api_key");
        expect(resolveReadiness("studio", makeContext()).blocker).toBe("api_key");
        expect(resolveReadiness("hunter-email-finder", makeContext()).blocker).toBe("api_key");
        expect(resolveReadiness("caller", makeContext()).blocker).toBe("setup");
        expect(resolveReadiness("edge", makeContext()).blocker).toBe("setup");
    });

    it("leaves features that are only waiting on content without a blocker", () => {
        expect(resolveReadiness("workflows", makeContext()).blocker).toBeUndefined();
        expect(resolveReadiness("knowledge", makeContext()).blocker).toBeUndefined();
    });
});
