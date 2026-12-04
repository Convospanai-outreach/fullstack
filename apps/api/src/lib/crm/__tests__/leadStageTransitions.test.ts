import { describe, expect, it, vi } from "vitest";
import { advanceLeadAfterReply, calculateLeadTransition } from "../leadStageTransitions";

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
