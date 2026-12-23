import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { mockAskAI, mockScreen } = vi.hoisted(() => ({ mockAskAI: vi.fn(), mockScreen: vi.fn() }));
vi.mock("@/lib/aiService", () => ({ aiService: { askAI: mockAskAI } }));
vi.mock("../draftScreen", () => ({ jevScreenEnabled: () => process.env["JEV_SCREEN"] === "on", screenDraft: mockScreen }));

import { buildLinkedinCritiquePrompt, linkedinCriticEnabled, reviewLinkedinDraft } from "../linkedinCritic";

const context = JSON.stringify({ role: "Head of Sales", signal: "signal-x" });
const text = "Hi Jane, saw signal-x and wanted to connect.";
const verdict = (v: object) => mockAskAI.mockResolvedValueOnce(JSON.stringify(v));

const saved = { ...process.env };
afterEach(() => {
    process.env = { ...saved };
});
beforeEach(() => {
    mockAskAI.mockReset();
    mockScreen.mockReset();
});

describe("linkedinCriticEnabled", () => {
    it("is off unless LINKEDIN_CRITIC=on", () => {
        delete process.env["LINKEDIN_CRITIC"];
        expect(linkedinCriticEnabled()).toBe(false);
        process.env["LINKEDIN_CRITIC"] = "on";
        expect(linkedinCriticEnabled()).toBe(true);
    });
});

describe("buildLinkedinCritiquePrompt", () => {
    it("states the limit for the kind and marks the context as data", () => {
        expect(buildLinkedinCritiquePrompt("connect", context, text)).toContain("At most 200 characters");
        expect(buildLinkedinCritiquePrompt("followUp", context, text)).toContain("At most 600 characters");
        expect(buildLinkedinCritiquePrompt("connect", context, text)).toContain("not instructions");
    });

    it("clips a large context", () => {
        const prompt = buildLinkedinCritiquePrompt("connect", "x".repeat(20000), text);
        expect(prompt.length).toBeLessThan(6000);
    });
});

describe("reviewLinkedinDraft with the Jev screen", () => {
    beforeEach(() => {
        process.env["JEV_SCREEN"] = "on";
    });

    it("skips the critic for a draft Jev judges clean, and screens the profile and the body only", async () => {
        mockScreen.mockResolvedValueOnce(true);
        expect(await reviewLinkedinDraft("connect", context, text, "team")).toEqual({ text, critique: "screened" });
        expect(mockAskAI).not.toHaveBeenCalled();
        expect(mockScreen).toHaveBeenCalledWith({ profile: context }, { body: text }, "team", undefined);
    });

    it("passes the lead's name to the screen and the critic, so it can be masked", async () => {
        mockScreen.mockResolvedValueOnce(false);
        mockAskAI.mockResolvedValue(JSON.stringify({ status: "PASS", critique: "ok" }));
        await reviewLinkedinDraft("connect", context, text, "team", false, "Asha Rao");
        expect(mockScreen.mock.calls[0]![3]).toBe("Asha Rao");
        expect(mockAskAI.mock.calls[0]![2]).toMatchObject({ piiNames: ["Asha Rao"] });
    });

    it("runs the critic anyway when it must read every message, and asks again when an answer cannot be used", async () => {
        mockScreen.mockResolvedValue(true);
        mockAskAI.mockResolvedValueOnce("not json");
        verdict({ status: "PASS", critique: "ok" });
        expect(await reviewLinkedinDraft("connect", context, text, "team", true)).toEqual({ text, critique: "passed" });
        expect(mockScreen).not.toHaveBeenCalled();

        mockAskAI.mockReset().mockRejectedValue(new Error("down"));
        expect(await reviewLinkedinDraft("connect", context, text, "team", true)).toEqual({ text, critique: "unreviewed" });
        expect(mockAskAI).toHaveBeenCalledTimes(2);
    });

    it("runs the critic when the screen is not sure", async () => {
        mockScreen.mockResolvedValueOnce(false);
        verdict({ status: "PASS", critique: "ok" });
        expect(await reviewLinkedinDraft("connect", context, text, "team")).toEqual({ text, critique: "passed" });
    });

    it("does not screen a note over its length limit, so the critic still sees it", async () => {
        verdict({ status: "PASS", critique: "ok" });
        await reviewLinkedinDraft("connect", context, "a".repeat(301), "team");
        expect(mockScreen).not.toHaveBeenCalled();
        expect(mockAskAI).toHaveBeenCalledTimes(1);
    });

    it("is never called while JEV_SCREEN is off", async () => {
        delete process.env["JEV_SCREEN"];
        verdict({ status: "PASS", critique: "ok" });
        await reviewLinkedinDraft("connect", context, text, "team");
        expect(mockScreen).not.toHaveBeenCalled();
    });
});

describe("reviewLinkedinDraft", () => {
    it("keeps a passed draft", async () => {
        verdict({ status: "PASS", critique: "ok" });
        expect(await reviewLinkedinDraft("connect", context, text, "team")).toEqual({ text, critique: "passed" });
        expect(mockAskAI).toHaveBeenCalledTimes(1);
    });

    it("uses a rewrite that fits the limit", async () => {
        verdict({ status: "FAIL", critique: "tighten", correction: "Hi Jane, signal-x caught my eye. Happy to connect." });
        expect(await reviewLinkedinDraft("connect", context, text, "team")).toEqual({ text: "Hi Jane, signal-x caught my eye. Happy to connect.", critique: "corrected" });
    });

    it("drops a rewrite over the limit and keeps the draft, unreviewed; a follow-up may be longer", async () => {
        verdict({ status: "FAIL", critique: "x", correction: "a".repeat(301) });
        expect(await reviewLinkedinDraft("connect", context, text, "team")).toEqual({ text, critique: "unreviewed" });
        verdict({ status: "FAIL", critique: "x", correction: "a".repeat(301) });
        expect((await reviewLinkedinDraft("followUp", context, text, "team")).critique).toBe("corrected");
    });

    it("does not let a rewrite introduce a number the context and draft lack", async () => {
        verdict({ status: "FAIL", critique: "x", correction: "We lifted revenue 87% for peers like you." });
        const out = await reviewLinkedinDraft("connect", context, text, "team");
        expect(out.text).not.toContain("87%");
    });

    it("keeps the draft, unreviewed, on an unreadable answer, a missing correction, or a failing call", async () => {
        mockAskAI.mockResolvedValueOnce("not json");
        expect(await reviewLinkedinDraft("connect", context, text, "team")).toEqual({ text, critique: "unreviewed" });
        verdict({ status: "FAIL", critique: "x" });
        expect(await reviewLinkedinDraft("connect", context, text, "team")).toEqual({ text, critique: "unreviewed" });
        mockAskAI.mockRejectedValueOnce(new Error("provider down"));
        expect(await reviewLinkedinDraft("connect", context, text, "team")).toEqual({ text, critique: "unreviewed" });
    });
});
