import { beforeEach, describe, expect, it, vi } from "vitest";

const load = vi.hoisted(() => vi.fn());
vi.mock("@/lib/ai/teamVoice", () => ({ loadBannedPhrases: load }));

import { bannedWordsProblem, stepTexts } from "../bannedWordsProblem";

describe("bannedWordsProblem", () => {
    beforeEach(() => load.mockReset().mockResolvedValue(["cheap", "act now"]));

    it("names the words a text uses, as its reader sees them", async () => {
        const problem = await bannedWordsProblem("t1", [{ html: "<h1>Not <b>ch</b>eap</h1><p>ACT  NOW!</p>" }]);
        expect(problem).toContain('("cheap", "act now")');
        expect(load).toHaveBeenCalledWith("t1");
    });

    it("says which message of a sequence has the word, leaving out steps that send nothing", async () => {
        const steps = [{ stepType: "EMAIL", subject: "Hello", body: "Hi" }, { stepType: "DELAY", subject: null, body: null }, { stepType: "EMAIL", subject: "A cheap way", body: "Hi" }];
        expect(await bannedWordsProblem("t1", stepTexts(steps))).toContain('(message 2: "cheap")');
    });

    it("does not read a condition's rules or a note for the team as a message", async () => {
        const steps = [{ stepType: "CONDITION", body: '{"leadStatusIn":["cheap"]}' }, { stepType: "manual-review", body: "Not cheap?" }, { stepType: "EMAIL", body: "Cheap" }];
        expect(await bannedWordsProblem("t1", stepTexts(steps))).toContain('(message 1: "cheap")');
        expect(await bannedWordsProblem("t1", stepTexts(steps.slice(0, 2)))).toBeNull();
    });

    it("reads plain text as written: angle brackets are not tags there", async () => {
        expect(await bannedWordsProblem("t1", [{ text: "Our <cheap> deals" }])).toContain('"cheap"');
        expect(await bannedWordsProblem("t1", stepTexts([{ stepType: "EMAIL", subject: "Our <cheap> deals", body: "Hi" }]))).toContain('"cheap"');
        expect(await bannedWordsProblem("t1", [{ html: '<p class="cheap">Hi</p>' }])).toBeNull();
    });

    it("has nothing to say about a longer word, clean copy, or a team without a list", async () => {
        expect(await bannedWordsProblem("t1", [{ text: "The cheapest" }])).toBeNull();
        load.mockResolvedValue([]);
        expect(await bannedWordsProblem("t1", [{ text: "cheap" }])).toBeNull();
    });
});
