import { beforeEach, describe, expect, it, vi } from "vitest";

const load = vi.hoisted(() => vi.fn());
vi.mock("@/lib/ai/teamVoice", () => ({ loadBannedPhrases: load }));

import { bannedWordsProblem, stepTexts } from "../bannedWordsProblem";

describe("bannedWordsProblem", () => {
    beforeEach(() => load.mockReset().mockResolvedValue(["cheap", "act now"]));

    it("names the words a text uses, as its reader sees them", async () => {
        const problem = await bannedWordsProblem("t1", [{ text: "<h1>Not <b>ch</b>eap</h1><p>ACT  NOW!</p>" }]);
        expect(problem).toContain('("cheap", "act now")');
        expect(load).toHaveBeenCalledWith("t1");
    });

    it("says which message of a sequence has the word, leaving out steps without text", async () => {
        const steps = [{ subject: "Hello", body: "Hi" }, { subject: null, body: null }, { subject: "A cheap way", body: "Hi" }];
        expect(await bannedWordsProblem("t1", stepTexts(steps))).toContain('(message 2: "cheap")');
    });

    it("has nothing to say about a longer word, clean copy, or a team without a list", async () => {
        expect(await bannedWordsProblem("t1", [{ text: "The cheapest" }])).toBeNull();
        load.mockResolvedValue([]);
        expect(await bannedWordsProblem("t1", [{ text: "cheap" }])).toBeNull();
    });
});
