import { describe, expect, it, vi } from "vitest";
import { advanceLeadAfterInterestedReply, advanceLeadAfterMeetingScheduled, advanceLeadAfterReply, advanceLeadToLost, advanceLeadToWon, calculateLeadTransition } from "../leadStageTransitions";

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

describe("a stage change", () => {
    /** Like Prisma: an update whose filter matches no row throws P2025. */
    function store(lead: { status: string; pipelineState: string; lostAt?: Date }, onRead: (stored: { pipelineState: string }) => void = () => {}) {
        const stored = { id: "lead-1", hotAt: null, ...lead };
        const update = vi.fn(async ({ where, data }: any) => {
            for (const field of ["status", "pipelineState"] as const) {
                if (where[field] !== undefined && where[field] !== stored[field]) throw Object.assign(new Error("not found"), { code: "P2025" });
            }
            const { leadActivities: _log, ...columns } = data;
            return { ...Object.assign(stored, columns) };
        });
        const findFirst = vi.fn(async () => { const read = { ...stored }; onRead(stored); return read; });
        return { stored, update, db: { lead: { findFirst, update } } };
    }

    it.each([
        ["an interested reply", advanceLeadAfterInterestedReply, "HOT", "REPLY", "Cold to Hot: replied with interest"],
        ["a meeting", advanceLeadAfterMeetingScheduled, "MEETING_CONFIRMED", "BOOKING", "Cold to Meeting Confirmed: booked a meeting"],
        ["won", advanceLeadToWon, "CLOSED_WON", "PERSON", "Cold to Won: marked as won"],
        ["not interested", advanceLeadToLost, "CLOSED_LOST", "PERSON", "Cold to Lost: marked as not interested"],
    ])("after %s is logged with its reason, in the same write", async (_what, advance, to, cause, title) => {
        const { db, update } = store({ status: "CONTACTED", pipelineState: "COLD" });

        expect(await advance(db, { leadId: "lead-1", userId: "user-1" })).toMatchObject({ leadStageChanged: true, pipelineState: to });

        const { where, data } = update.mock.calls[0]![0];
        expect(where).toEqual({ id: "lead-1", status: "CONTACTED", pipelineState: "COLD" });
        expect(data.leadActivities.create).toMatchObject({ type: "STAGE_CHANGED", title, createdBy: "user-1", metadata: { from: "COLD", to, cause } });
    });

    it("a win clears why the deal was lost before, and a loss without a reason keeps none from earlier", async () => {
        const won = store({ status: "LOST", pipelineState: "CLOSED_LOST" });
        await advanceLeadToWon(won.db, { leadId: "lead-1" });
        expect(won.update.mock.calls[0]![0].data).toMatchObject({ pipelineState: "CLOSED_WON", lostAt: null, lostReason: null, lostNote: null });
        const lost = store({ status: "REPLIED", pipelineState: "HOT" });
        await advanceLeadToLost(lost.db, { leadId: "lead-1" });
        expect(lost.update.mock.calls[0]![0].data).toMatchObject({ pipelineState: "CLOSED_LOST", lostReason: null, lostNote: null });
    });

    it("never undoes a win saved in between", async () => {
        const { db, stored } = store({ status: "CONTACTED", pipelineState: "HOT" }, (lead) => { lead.pipelineState = "CLOSED_WON"; });

        const result = await advanceLeadAfterMeetingScheduled(db, { leadId: "lead-1" });

        expect(stored.pipelineState).toBe("CLOSED_WON");
        expect(result.pipelineState).toBe("CLOSED_WON");
    });

    it("leaves a lost lead lost on an interested reply", async () => {
        const { db, update } = store({ status: "LOST", pipelineState: "CLOSED_LOST" });

        expect((await advanceLeadAfterInterestedReply(db, { leadId: "lead-1" })).leadStageChanged).toBe(false);
        expect(update).not.toHaveBeenCalled();
    });

    it("logs an interested reply on a lead that is Hot already, so points no longer cool it down", async () => {
        const { db, update } = store({ status: "REPLIED", pipelineState: "HOT" });

        expect(await advanceLeadAfterInterestedReply(db, { leadId: "lead-1" })).toMatchObject({ leadStageChanged: false, pipelineState: "HOT" });

        const { where, data } = update.mock.calls[0]![0];
        expect(where).toEqual({ id: "lead-1", pipelineState: "HOT" });
        expect(data).toEqual({ leadActivities: { create: expect.objectContaining({ title: "Stays Hot: replied with interest", metadata: { from: "HOT", to: "HOT", cause: "REPLY", why: "replied with interest" } }) } });
    });

    it("logs nothing when a lead that is already lost is reported lost again", async () => {
        const { db, update } = store({ status: "REPLIED", pipelineState: "CLOSED_LOST" });

        await advanceLeadToLost(db, { leadId: "lead-1" });

        expect(update.mock.calls[0]![0].data).toEqual({ status: "LOST", lostAt: expect.any(Date) });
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
