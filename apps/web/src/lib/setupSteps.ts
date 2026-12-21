// Setup wizard: who the team does outreach for, and which steps that shows.
// Step ids stay fixed (deep links like /setup?step=3 depend on them); a personal
// user simply doesn't see the company-only steps.

export type OutreachMode = "personal" | "company";

/** Workspace Identity (brand), Handoffs, Invite Your Team. */
export const PERSONAL_HIDDEN_STEPS: ReadonlySet<number> = new Set([2, 11, 13]);

export function readOutreachMode(aiConfig: unknown): OutreachMode | null {
    const mode = (aiConfig as { outreachMode?: unknown } | null)?.outreachMode;
    return mode === "personal" || mode === "company" ? mode : null;
}

// The data responsibility notice (step 1). Bump the version when its wording changes; the API route keeps the same
// value, and both read apps/web/tests/fixtures/data-responsibility.json in their tests.
export const DATA_RESPONSIBILITY_VERSION = "2026-11";

// Whether the team has agreed to the current notice. Stored in the team's aiConfig as dataResponsibility.
export function hasDataResponsibilityAck(aiConfig: unknown): boolean {
    const record = (aiConfig as { dataResponsibility?: { version?: unknown } } | null)?.dataResponsibility;
    return record?.version === DATA_RESPONSIBILITY_VERSION;
}

export type SetupFlow = "quick" | "full";

/** Launch Brief, Scan Your Website, Lead Inputs, Campaign Plan: what a first draft needs. Sending (mailbox, voice) comes after. */
export const QUICK_START_STEPS: ReadonlySet<number> = new Set([1, 15, 7, 8]);

export function visibleStepIds(stepIds: readonly number[], mode: OutreachMode | null, flow: SetupFlow = "full"): number[] {
    const byMode = mode === "personal" ? stepIds.filter((id) => !PERSONAL_HIDDEN_STEPS.has(id)) : [...stepIds];
    return flow === "quick" ? byMode.filter((id) => QUICK_START_STEPS.has(id)) : byMode;
}

/** The visible step after `current`, or null when it is the last one. */
export function nextStepId(visible: readonly number[], current: number): number | null {
    // By position, not by id: the scan step (id 15) sits between steps 2 and 3.
    const index = visible.indexOf(current);
    return index >= 0 ? visible[index + 1] ?? null : null;
}

/** The visible step before `current`, or null when it is the first one. */
export function previousStepId(visible: readonly number[], current: number): number | null {
    const index = visible.indexOf(current);
    return index > 0 ? visible[index - 1] ?? null : null;
}
