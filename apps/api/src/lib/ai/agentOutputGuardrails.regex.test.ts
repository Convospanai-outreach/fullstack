import { describe, expect, it } from "vitest";
import { enforceAgentOutputGuardrails } from "./agentOutputGuardrails";

describe("agentOutputGuardrails repeated claims", () => {
    it("removes every sentence that makes an ungrounded reference claim", () => {
        const { text } = enforceAgentOutputGuardrails("According to our data it works. According to our data it wins. Hello there.", { sourceContext: "" });
        expect(text).toBe("Hello there.");
    });
});

describe("entity grounding", () => {
    it("drops a sentence with a URL or email that is not in the context", () => {
        const out = enforceAgentOutputGuardrails("Book at https://evil.example/x today. We help teams.", {
            sourceContext: "We help teams grow.",
            strictGrounding: true,
        });
        expect(out.text).toBe("We help teams.");
        expect(out.issues.some((i) => i.code === "UNGROUNDED_ENTITY")).toBe(true);
        const mail = enforceAgentOutputGuardrails("Write to ceo@fake.io for details.", { sourceContext: "", strictGrounding: true });
        expect(mail.issues.some((i) => i.code === "UNGROUNDED_ENTITY")).toBe(true);
    });

    it("keeps a URL that the context contains, ignoring trailing punctuation and case", () => {
        const out = enforceAgentOutputGuardrails("Book at HTTPS://Cal.com/acme.", {
            sourceContext: "Booking link: https://cal.com/acme",
            strictGrounding: true,
        });
        expect(out.text).toContain("Cal.com/acme");
        expect(out.issues).toEqual([]);
    });

    it("also checks a link written without a scheme", () => {
        const out = enforceAgentOutputGuardrails("Book at cal.com/fake-person today. We help teams.", { sourceContext: "We help teams grow.", strictGrounding: true });
        expect(out.issues.some((i) => i.code === "UNGROUNDED_ENTITY")).toBe(true);
        expect(out.text).toBe("We help teams.");
    });
});
