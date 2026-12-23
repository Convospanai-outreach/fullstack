import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { mockAskAI } = vi.hoisted(() => ({ mockAskAI: vi.fn() }));

const { mockScreenOn, mockScreen } = vi.hoisted(() => ({ mockScreenOn: vi.fn().mockReturnValue(false), mockScreen: vi.fn() }));
vi.mock("../draftScreen", () => ({ jevScreenEnabled: mockScreenOn, screenDraft: mockScreen }));
vi.mock("@/lib/aiService", () => ({ aiService: { askAI: mockAskAI } }));
vi.mock("@/modules/learning/learningService", () => ({ LearningService: { getMemories: vi.fn().mockResolvedValue([]) } }));
vi.mock("../rubricCritic", async (importOriginal) => ({
    ...(await importOriginal<typeof import("../rubricCritic")>()),
    loadCriticRubric: () => null,
}));

import { legacyCriticEnabled, reviewLegacyDraft } from "../emailComposer";

const lead = { id: "lead-1", fullName: "Jane Doe", jobTitle: "VP Sales", company: "Acme Corp", email: "jane@example.com", enrichedData: { signal: "signal-x" } };
const draft = { subject: "Draft subject", body: "Draft body" };

const saved = { ...process.env };
afterEach(() => {
    process.env = { ...saved };
});
beforeEach(() => mockAskAI.mockReset());

describe("legacyCriticEnabled", () => {
    it("is off unless LEGACY_CRITIC=on", () => {
        delete process.env["LEGACY_CRITIC"];
        expect(legacyCriticEnabled()).toBe(false);
        process.env["LEGACY_CRITIC"] = "on";
        expect(legacyCriticEnabled()).toBe(true);
    });
});

describe("reviewLegacyDraft with the Jev screen", () => {
    afterEach(() => {
        mockScreenOn.mockReturnValue(false);
        mockScreen.mockReset();
    });

    it("skips the critic for a draft judged clean", async () => {
        mockScreenOn.mockReturnValue(true);
        mockScreen.mockResolvedValue(true);
        expect(await reviewLegacyDraft(lead, null, draft, "team")).toEqual({ draft, critique: "screened", rubricCritic: false });
        expect(mockAskAI).not.toHaveBeenCalled();
        expect(mockScreen.mock.calls[0]![3]).toBe("Jane Doe");
    });

    it("tells the critic what the campaign is for, so a number from it is not a made-up one", async () => {
        mockAskAI.mockResolvedValue(JSON.stringify({ status: "PASS", critique: "ok" }));
        await reviewLegacyDraft(lead, null, draft, "team", false, undefined, "Diwali offer: Cut downtime by 30%");
        expect(mockAskAI.mock.calls[0]![0]).toContain("Diwali offer: Cut downtime by 30%");
    });

    it("runs the critic when the draft is not judged clean", async () => {
        mockScreenOn.mockReturnValue(true);
        mockScreen.mockResolvedValue(false);
        mockAskAI.mockResolvedValue(JSON.stringify({ status: "PASS", critique: "ok" }));
        expect((await reviewLegacyDraft(lead, null, draft, "team")).critique).toBe("passed");
        expect(mockAskAI).toHaveBeenCalledTimes(1);
    });
});

describe("reviewLegacyDraft", () => {
    it("keeps a passed draft", async () => {
        mockAskAI.mockResolvedValue(JSON.stringify({ status: "PASS", critique: "ok" }));
        expect(await reviewLegacyDraft(lead, null, draft, "team")).toEqual({ draft, critique: "passed", rubricCritic: false });
        expect(mockAskAI).toHaveBeenCalledTimes(1);
    });

    it("uses the critic's rewrite, and marks it corrected", async () => {
        mockAskAI.mockResolvedValue(JSON.stringify({ status: "FAIL", critique: "tighten", correction: { subject: "New subject", body: "New body" } }));
        const out = await reviewLegacyDraft(lead, null, draft, "team");
        expect(out).toMatchObject({ draft: { subject: "New subject", body: "New body" }, critique: "corrected" });
    });

    it("keeps the draft and marks it unreviewed when the critic's answer is unusable", async () => {
        mockAskAI.mockResolvedValue("not json");
        expect(await reviewLegacyDraft(lead, null, draft, "team")).toMatchObject({ draft, critique: "unreviewed" });
    });

    it("keeps the draft and marks it unreviewed when the critic call fails", async () => {
        mockAskAI.mockRejectedValueOnce(new Error("provider down"));
        expect(await reviewLegacyDraft(lead, null, draft, "team")).toMatchObject({ draft, critique: "unreviewed" });
    });

    it("when the critic must read it: no screen, and a second try when the first answer cannot be used or the call fails", async () => {
        mockScreenOn.mockReturnValue(true);
        mockAskAI.mockRejectedValueOnce(new Error("provider down")).mockResolvedValueOnce(JSON.stringify({ status: "PASS", critique: "ok" }));
        expect(await reviewLegacyDraft(lead, null, draft, "team", true)).toMatchObject({ critique: "passed" });
        expect(mockScreen).not.toHaveBeenCalled();
        mockScreenOn.mockReturnValue(false);

        mockAskAI.mockReset().mockResolvedValue("not json");
        expect(await reviewLegacyDraft(lead, null, draft, "team", true)).toMatchObject({ draft, critique: "unreviewed" });
        expect(mockAskAI).toHaveBeenCalledTimes(2);
    });

    it("does not let a rewrite introduce a number the draft and the lead facts lack", async () => {
        mockAskAI.mockResolvedValue(JSON.stringify({ status: "FAIL", critique: "x", correction: { subject: "S", body: "We lifted revenue 87% for peers." } }));
        const out = await reviewLegacyDraft(lead, null, draft, "team");
        expect(out.draft.body).not.toContain("87%");
    });
});
