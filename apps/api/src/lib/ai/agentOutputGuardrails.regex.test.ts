import { describe, expect, it } from "vitest";
import { enforceAgentOutputGuardrails } from "./agentOutputGuardrails";

describe("agentOutputGuardrails repeated claims", () => {
    it("removes every sentence that makes an ungrounded reference claim", () => {
        const { text } = enforceAgentOutputGuardrails("According to our data it works. According to our data it wins. Hello there.", { sourceContext: "" });
        expect(text).toBe("Hello there.");
    });
});
