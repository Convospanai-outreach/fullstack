import { beforeEach, describe, expect, it, vi } from "vitest";
import type { NextRequest } from "next/server";

const { mockContext, mockAskAI } = vi.hoisted(() => ({ mockContext: vi.fn(), mockAskAI: vi.fn() }));
vi.mock("@/lib/auth", () => ({ getCurrentContext: mockContext }));
vi.mock("@/lib/aiService", () => ({ aiService: { askAI: mockAskAI } }));

import { POST } from "./route";

const post = (body: unknown) => POST(new Request("http://x", { method: "POST", body: JSON.stringify(body) }) as NextRequest);
const brief = {
    context: "Target language: English.",
    mission: "Write campaign content for dentists.",
    config: { formality: 80, directness: 20, talkingPoints: ["Same-day setup"], avoidWords: ["cheap", "guru"] },
};

describe("POST /studio/preview", () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mockContext.mockResolvedValue({ teamId: "t1" });
        mockAskAI.mockResolvedValue("Hello doctor.");
    });

    it("has the AI write from the brief, the sliders and the avoid words, in the team's voice", async () => {
        const res = await post(brief);
        expect(await res.json()).toEqual({ response: "Hello doctor." });
        const [prompt, teamId, options] = mockAskAI.mock.calls[0]!;
        expect(teamId).toBe("t1");
        expect(options).toMatchObject({ teamVoice: "copy" });
        for (const part of ["Write campaign content for dentists.", "Target language: English.", "Formality: 80 of 100", "Directness: 20 of 100", "Same-day setup", "cheap, guru"]) {
            expect(prompt).toContain(part);
        }
    });

    it("keeps a long brief inside the size limit, with the sliders and avoid words", async () => {
        await post({ ...brief, mission: "m".repeat(9000), context: "c".repeat(9000) });
        const [prompt] = mockAskAI.mock.calls[0]!;
        expect(prompt.length).toBeLessThanOrEqual(6000);
        expect(prompt).toContain("cheap, guru");
    });

    it("keeps the facts the brief gave, on their own lines, and drops invented ones", async () => {
        mockAskAI.mockResolvedValue("Setup takes 24 hours.\n\nSee https://acme.example/demo\nClinics saw 340% more calls.");
        const res = await post({ ...brief, mission: "Setup takes 24 hours. Link https://acme.example/demo" });
        expect(await res.json()).toEqual({ response: "Setup takes 24 hours.\n\nSee https://acme.example/demo" });
        expect(mockAskAI.mock.calls[0]![2]).toMatchObject({ disableGuardrails: true });
    });

    it("fails, rather than blanking the preview, when nothing in the reply can be kept", async () => {
        mockAskAI.mockResolvedValue("Clinics saw 340% more calls.");
        const res = await post(brief);
        expect(res.status).toBe(422);
        expect((await res.json()).error).toMatch(/facts/);
    });

    it("sends a long never-use list whole", async () => {
        const avoidWords = Array.from({ length: 120 }, (_, i) => `word${i}`);
        await post({ ...brief, mission: "m".repeat(9000), config: { ...brief.config, avoidWords } });
        const [prompt] = mockAskAI.mock.calls[0]!;
        expect(prompt).toContain(avoidWords.join(", "));
        expect(prompt.length).toBeLessThanOrEqual(6000);
    });

    it.each([
        ["six links", { ...brief, mission: Array.from({ length: 6 }, (_, i) => `https://a.example/${i}`).join(" ") }, /external URLs/],
        ["lists that leave no room", { ...brief, config: { ...brief.config, avoidWords: ["x".repeat(6000)] } }, /too long/],
    ])("refuses %s with the reason, before any charge", async (_label, body, reason) => {
        const res = await post(body);
        expect(res.status).toBe(400);
        expect((await res.json()).error).toMatch(reason);
        expect(mockAskAI).not.toHaveBeenCalled();
    });

    it("says when the team is out of credits", async () => {
        mockAskAI.mockRejectedValue(new Error("Insufficient credits"));
        const res = await post(brief);
        expect(res.status).toBe(402);
        expect(await res.json()).toEqual({ error: "Insufficient credits" });
    });

    it("refuses a caller with no team", async () => {
        mockContext.mockResolvedValue({});
        expect((await post(brief)).status).toBe(401);
        expect(mockAskAI).not.toHaveBeenCalled();
    });
});
