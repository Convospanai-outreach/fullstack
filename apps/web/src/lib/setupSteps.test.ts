import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { DATA_RESPONSIBILITY_VERSION, hasDataResponsibilityAck, nextStepId, previousStepId, readOutreachMode, visibleStepIds } from "./setupSteps";

const ALL = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13];
const WIZARD_ORDER = [1, 2, 15, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14];

describe("setup steps by outreach mode", () => {
    it("shows every step to a company, or before the question is answered", () => {
        expect(visibleStepIds(ALL, "company")).toEqual(ALL);
        expect(visibleStepIds(ALL, null)).toEqual(ALL);
    });

    it("hides brand details, handoffs and team invites from a personal user", () => {
        expect(visibleStepIds(ALL, "personal")).toEqual([1, 3, 4, 5, 6, 7, 8, 9, 10, 12]);
    });

    it("moves over hidden steps and stops at the ends", () => {
        const personal = visibleStepIds(ALL, "personal");
        expect(nextStepId(personal, 1)).toBe(3);
        expect(nextStepId(personal, 10)).toBe(12);
        expect(nextStepId(personal, 12)).toBeNull();
        expect(previousStepId(personal, 3)).toBe(1);
        expect(previousStepId(personal, 12)).toBe(10);
        expect(previousStepId(personal, 1)).toBeNull();
    });

    it("follows the wizard's order, not the id order: the scan step (15) sits between 2 and 3", () => {
        const order = [1, 2, 15, 3, 4];
        expect(nextStepId(order, 2)).toBe(15);
        expect(nextStepId(order, 15)).toBe(3);
        expect(nextStepId(order, 4)).toBeNull();
        expect(previousStepId(order, 3)).toBe(15);
        expect(previousStepId(order, 15)).toBe(2);
        expect(nextStepId(order, 99)).toBeNull();
    });

    it("reads only the two known answers from aiConfig", () => {
        expect(readOutreachMode({ outreachMode: "personal" })).toBe("personal");
        expect(readOutreachMode({ outreachMode: "company" })).toBe("company");
        expect(readOutreachMode({ outreachMode: "agency" })).toBeNull();
        expect(readOutreachMode({})).toBeNull();
        expect(readOutreachMode(null)).toBeNull();
    });
});

describe("data responsibility acknowledgement", () => {
    // The API route (apps/api/routes/setup/save) keeps the same version; both are read from this fixture.
    it("uses the version in the shared fixture", () => {
        const fixture = JSON.parse(readFileSync(resolve(__dirname, "../../tests/fixtures/data-responsibility.json"), "utf8")) as { version: string };
        expect(DATA_RESPONSIBILITY_VERSION).toBe(fixture.version);
    });

    it("counts only an acknowledgement of the current notice version", () => {
        expect(hasDataResponsibilityAck({ dataResponsibility: { version: "2026-11", acknowledgedBy: "user-1", acknowledgedAt: "2026-11-01T10:00:00.000Z" } })).toBe(true);
        expect(hasDataResponsibilityAck({ dataResponsibility: { version: "2026-10", acknowledgedBy: "user-1", acknowledgedAt: "2026-10-01T10:00:00.000Z" } })).toBe(false);
        expect(hasDataResponsibilityAck({ outreachMode: "company" })).toBe(false);
        expect(hasDataResponsibilityAck(null)).toBe(false);
    });
});

describe("quick start flow", () => {
    it("keeps only the steps that lead to a first draft, in wizard order", () => {
        expect(visibleStepIds(WIZARD_ORDER, "company", "quick")).toEqual([1, 15, 7, 8]);
        expect(visibleStepIds(WIZARD_ORDER, null, "quick")).toEqual([1, 15, 7, 8]);
    });

    it("does not change the full flow", () => {
        expect(visibleStepIds(WIZARD_ORDER, "company", "full")).toEqual(WIZARD_ORDER);
        expect(visibleStepIds(WIZARD_ORDER, "company")).toEqual(WIZARD_ORDER);
    });

    it("walks quick start in order and ends after the campaign", () => {
        const quick = visibleStepIds(WIZARD_ORDER, "personal", "quick");
        expect(quick).toEqual([1, 15, 7, 8]);
        expect(nextStepId(quick, 1)).toBe(15);
        expect(nextStepId(quick, 15)).toBe(7);
        expect(nextStepId(quick, 8)).toBeNull();
    });
});
