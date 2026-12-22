import { enforceMultilineGuardrails } from "@/lib/ai/agentOutputGuardrails";

// The first draft is model output that no guardrail has seen (JSON answers skip them). Strict
// grounding would delete sentences like "a 15 minute call", so the draft is left as written and the
// claims it cannot back are listed instead, for the caller to hold it for a person.
export function findUngroundedClaims(input: unknown, draft: { subject?: string; body?: string }): string[] {
    const options = { sourceContext: JSON.stringify(input), strictGrounding: true };
    const issues = [
        ...enforceMultilineGuardrails(String(draft.subject || ""), options).issues,
        ...enforceMultilineGuardrails(String(draft.body || ""), options).issues,
    ];
    return [...new Set(issues.filter((issue) => issue.severity === "block").map((issue) => issue.code))];
}
