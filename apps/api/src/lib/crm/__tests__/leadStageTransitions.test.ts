import { describe, expect, it, vi } from "vitest";
import { advanceLeadAfterReply, advanceLeadToLost, calculateLeadTransition } from "../leadStageTransitions";

const DO_NOT_CONTACT = ["DNC", "DO_NOT_CONTACT", "OPT_OUT", "UNSUBSCRIBED", "BOUNCED", "STOPPED", "unsubscribed"];
const ACTIONS = ["EMAIL_SENT", "EMAIL_OPENED", "EMAIL_CLICKED", "REPLY_RECEIVED", "INTERESTED_REPLY", "MEETING_SCHEDULED"] as const;

describe("do-not-contact statuses", () => {
    it.each(ACTIONS)("keeps the status on %s", (action) => {
        for (const status of DO_NOT_CONTACT) {
            // COLD, because EMAIL_SENT returns early on later stages and would not exercise the status rule.
            const result = calculateLeadTransition({ id: "lead-1", status, pipelineState: "COLD" }, action);
            expect(result.status).toBe(status);
        }
    });

    it("writes nothing when a DNC lead replies again", async () => {
        const lead = { id: "lead-1", status: "DNC", pipelineState: "COLD" };
        const update = vi.fn();
        const result = await advanceLeadAfterReply(
            { lead: { findFirst: vi.fn().mockResolvedValue(lead), update } },
            { leadId: "lead-1", teamId: "team-1" }
        );
        expect(update).not.toHaveBeenCalled();
        expect(result.leadStatus).toBe("DNC");
    });
});

describe("marking a won lead lost", () => {
    it.each([
        { status: "WON", pipelineState: "CLOSED_WON" },
        { status: "WON", pipelineState: "HOT" },
        { status: "REPLIED", pipelineState: "CLOSED_WON" },
    ])("changes nothing for %o", async (won) => {
        expect(calculateLeadTransition({ id: "lead-1", ...won }, "LOST")).toEqual(won);

        const update = vi.fn();
        const result = await advanceLeadToLost({ lead: { findFirst: vi.fn().mockResolvedValue({ id: "lead-1", ...won }), update } }, { leadId: "lead-1" });
        expect(update).not.toHaveBeenCalled();
        expect(result.leadStageChanged).toBe(false);
    });

    it("still marks an open lead lost", () => {
        expect(calculateLeadTransition({ id: "lead-1", status: "REPLIED", pipelineState: "HOT" }, "LOST").pipelineState).toBe("CLOSED_LOST");
    });
});

describe("an opt-out saved while a transition is running", () => {
    it("is not overwritten by the status read before it", async () => {
        const stored = { id: "lead-1", status: "CONTACTED", pipelineState: "COLD" };
        const findFirst = vi.fn().mockImplementation(async () => {
            const snapshot = { ...stored };
            stored.status = "DNC"; // the opt-out lands right after the first read
            return snapshot;
        });
        // Like Prisma: an update whose filter matches no row throws P2025.
        const update = vi.fn().mockImplementation(async ({ where, data }: any) => {
            if (where.status !== undefined && where.status !== stored.status) {
                throw Object.assign(new Error("No record found for an update"), { code: "P2025" });
            }
            return { ...Object.assign(stored, data) };
        });

        const result = await advanceLeadAfterReply({ lead: { findFirst, update } }, { leadId: "lead-1" });

        expect(stored.status).toBe("DNC");
        expect(result.leadStatus).toBe("DNC");
    });
});
