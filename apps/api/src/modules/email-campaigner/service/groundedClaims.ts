import { enforceMultilineGuardrails } from "@/lib/ai/agentOutputGuardrails";

// Names that happen to hold a digit, not claims: B2B, Q1, G2.
const NAMES_WITH_DIGITS = /\b[A-Z]\d{1,2}[A-Z]?\b|\b24\/7\b/g;

// The first draft is model output that no guardrail has seen (JSON answers skip them). Strict
// grounding would delete sentences like "a 15 minute call", so the draft is left as written and the
// claims it cannot back are listed instead, for the caller to hold it for a person.
export function findUngroundedClaims(input: unknown, draft: { subject?: string; body?: string }): string[] {
    const claims = (text?: string) => String(text || "").replace(NAMES_WITH_DIGITS, "");
    const options = { sourceContext: JSON.stringify(input), strictGrounding: true };
    const issues = [
        ...enforceMultilineGuardrails(claims(draft.subject), options).issues,
        ...enforceMultilineGuardrails(claims(draft.body), options).issues,
    ];
    return [...new Set(issues.filter((issue) => issue.severity === "block").map((issue) => issue.code))];
}
