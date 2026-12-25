import { describe, expect, it, vi, beforeEach } from "vitest";
import { ConversationState } from "@prisma/client";

vi.mock("@/lib/db", () => ({
    prisma: {
        lead: { findFirst: vi.fn(), findUnique: vi.fn(), update: vi.fn(), updateMany: vi.fn() },
        teamMember: { findMany: vi.fn() },
        meetingCoordinationQueue: { findUnique: vi.fn(), findMany: vi.fn(), create: vi.fn(), update: vi.fn(), updateMany: vi.fn() },
        conversationThread: { findFirst: vi.fn(), findUnique: vi.fn() },
        leadActivity: { create: vi.fn() },
    },
}));

vi.mock("@/lib/notifications", () => ({ NotificationDispatcher: { send: vi.fn() } }));

vi.mock("@/modules/conversation/ConversationService", () => ({
    ConversationService: {
        startThread: vi.fn(),
        transitionState: vi.fn(),
    },
}));

import { prisma } from "@/lib/db";
import { ConversationService } from "@/modules/conversation/ConversationService";
import { NotificationDispatcher } from "@/lib/notifications";
import { CallerService } from "./CallerService";
import type { LostReason } from "../../../../../packages/db/leadStage";

describe("CallerService", () => {
    beforeEach(() => {
        vi.clearAllMocks();
    });

    describe("getQueue", () => {
        it("scopes both the assigned and pool queries to the caller's team via the lead relation", async () => {
            (prisma.meetingCoordinationQueue.findMany as any).mockResolvedValue([]);

            await CallerService.getQueue("user-1", "team-a");

            expect(prisma.meetingCoordinationQueue.findMany).toHaveBeenCalledWith(
                expect.objectContaining({
                    where: expect.objectContaining({ assignedUserId: "user-1", lead: { teamId: "team-a" } }),
                })
            );
            expect(prisma.meetingCoordinationQueue.findMany).toHaveBeenCalledWith(
                expect.objectContaining({
                    where: expect.objectContaining({ assignedUserId: null, lead: { teamId: "team-a" } }),
                })
            );
        });
    });

    describe("claimLead", () => {
        it("refuses to claim a lead belonging to another team", async () => {
            (prisma.lead.findFirst as any).mockResolvedValue(null);

            await expect(CallerService.claimLead("lead-from-team-b", "user-1", "team-a")).rejects.toThrow("LEAD_NOT_FOUND");

            expect(prisma.lead.findFirst).toHaveBeenCalledWith({
                where: { id: "lead-from-team-b", teamId: "team-a" },
                select: { id: true },
            });
            expect(prisma.lead.update).not.toHaveBeenCalled();
        });

        it("claims a lead belonging to the caller's own team, and logs who claimed it", async () => {
            (prisma.lead.findFirst as any).mockResolvedValue({ id: "lead-1", pipelineState: "HOT" });
            (prisma.meetingCoordinationQueue.findUnique as any).mockResolvedValue({ id: "queue-1" });
            (prisma.conversationThread.findFirst as any).mockResolvedValue(null);
            (ConversationService.startThread as any).mockResolvedValue({ id: "thread-1" });
            (prisma.meetingCoordinationQueue.update as any).mockResolvedValue({ id: "queue-1" });

            await CallerService.claimLead("lead-1", "user-1", "team-a");

            expect(prisma.lead.update).toHaveBeenCalledExactlyOnceWith({
                where: { id: "lead-1", teamId: "team-a", pipelineState: "HOT" },
                data: expect.objectContaining({
                    pipelineState: "COORDINATING",
                    leadActivities: { create: expect.objectContaining({ title: "Hot to Meeting Coordination: claimed by a caller", createdBy: "user-1" }) },
                }),
            });
        });

        it.each(["COORDINATING", "MEETING_CONFIRMED", "COMPLETED", "CLOSED_WON", "CLOSED_LOST"])("does not move a %s lead back when it is claimed", async (pipelineState) => {
            (prisma.lead.findFirst as any).mockResolvedValue({ id: "lead-1", pipelineState });
            (prisma.meetingCoordinationQueue.findUnique as any).mockResolvedValue({ id: "queue-1" });
            (prisma.conversationThread.findFirst as any).mockResolvedValue({ id: "thread-1", state: ConversationState.COORDINATING });
            (prisma.meetingCoordinationQueue.update as any).mockResolvedValue({ id: "queue-1" });

            await CallerService.claimLead("lead-1", "user-1", "team-a");

            expect(prisma.lead.update).not.toHaveBeenCalled();
        });

        it("changes nothing on the lead or its conversation when someone else already claimed it", async () => {
            (prisma.lead.findFirst as any).mockResolvedValue({ id: "lead-1" });
            (prisma.meetingCoordinationQueue.findUnique as any).mockResolvedValue({ id: "queue-1", status: "IN_PROGRESS", priority: 1 });
            (prisma.conversationThread.findFirst as any).mockResolvedValue({ id: "thread-1", state: ConversationState.HANDOFF_REQUIRED });
            (prisma.meetingCoordinationQueue.update as any).mockRejectedValueOnce(new Error("No record was found for an update"));

            await expect(CallerService.claimLead("lead-1", "user-2", "team-a")).rejects.toThrow("LEAD_ALREADY_CLAIMED");

            expect(prisma.lead.update).not.toHaveBeenCalled();
            expect(ConversationService.transitionState).not.toHaveBeenCalled();
            expect(prisma.meetingCoordinationQueue.updateMany).not.toHaveBeenCalled();
        });

        it.each([
            ["the conversation", () => (ConversationService.transitionState as any).mockRejectedValueOnce(new Error("db down"))],
            ["the lead", () => (prisma.lead.update as any).mockRejectedValueOnce(new Error("db down"))],
        ])("puts the lead back in the pool when moving %s fails, so it can be claimed again", async (_what, fail) => {
            (prisma.lead.findFirst as any).mockResolvedValue({ id: "lead-1" });
            (prisma.meetingCoordinationQueue.findUnique as any).mockResolvedValue({ id: "queue-1", status: "PENDING", priority: 1 });
            (prisma.conversationThread.findFirst as any).mockResolvedValue({ id: "thread-1", state: ConversationState.HANDOFF_REQUIRED });
            (prisma.meetingCoordinationQueue.update as any).mockResolvedValue({ id: "queue-1" });
            fail();

            await expect(CallerService.claimLead("lead-1", "user-1", "team-a")).rejects.toThrow("db down");

            expect(prisma.meetingCoordinationQueue.updateMany).toHaveBeenCalledWith({
                where: { leadId: "lead-1", assignedUserId: "user-1", status: "IN_PROGRESS" },
                data: { assignedUserId: null, status: "PENDING" },
            });
        });
    });

    describe("ensureQueueEntry", () => {
        beforeEach(() => {
            (prisma.conversationThread.findFirst as any).mockResolvedValue({ id: "t1", state: ConversationState.HANDOFF_REQUIRED });
        });

        it("queues a HOT lead above a WARM one", async () => {
            (prisma.meetingCoordinationQueue.findUnique as any).mockResolvedValue(null);
            await CallerService.ensureQueueEntry("lead-hot", "HOT");
            await CallerService.ensureQueueEntry("lead-warm", "WARM");

            expect(prisma.meetingCoordinationQueue.create).toHaveBeenNthCalledWith(1, { data: { leadId: "lead-hot", status: "PENDING", priority: 1 } });
            expect(prisma.meetingCoordinationQueue.create).toHaveBeenNthCalledWith(2, { data: { leadId: "lead-warm", status: "PENDING", priority: 0 } });
        });

        it("raises a waiting WARM entry to HOT priority when the lead turns HOT", async () => {
            (prisma.meetingCoordinationQueue.findUnique as any).mockResolvedValue({ leadId: "lead-1", status: "PENDING", priority: 0 });
            await CallerService.ensureQueueEntry("lead-1", "HOT");

            expect(prisma.meetingCoordinationQueue.create).not.toHaveBeenCalled();
            expect(prisma.meetingCoordinationQueue.update).toHaveBeenCalledWith({ where: { leadId: "lead-1" }, data: { priority: 1 } });
        });

        it("leaves a claimed or finished entry alone", async () => {
            (prisma.meetingCoordinationQueue.findUnique as any).mockResolvedValue({ leadId: "lead-1", status: "IN_PROGRESS", priority: 0 });
            await CallerService.ensureQueueEntry("lead-1", "HOT");

            expect(prisma.meetingCoordinationQueue.update).not.toHaveBeenCalled();
        });

        it("does not lower the priority of a HOT entry when the lead is scored WARM", async () => {
            (prisma.meetingCoordinationQueue.findUnique as any).mockResolvedValue({ leadId: "lead-1", status: "PENDING", priority: 1 });
            await CallerService.ensureQueueEntry("lead-1", "WARM");

            expect(prisma.meetingCoordinationQueue.update).not.toHaveBeenCalled();
        });

        it("names the tier in the new conversation thread's first transition", async () => {
            (prisma.meetingCoordinationQueue.findUnique as any).mockResolvedValue(null);
            (prisma.conversationThread.findFirst as any).mockResolvedValue(null);
            (ConversationService.startThread as any).mockResolvedValue({ id: "t-new" });
            await CallerService.ensureQueueEntry("lead-1", "WARM");

            expect(ConversationService.transitionState).toHaveBeenCalledWith("t-new", ConversationState.ENGAGED, "Auto: Lead scored WARM");
        });

        describe("alerting callers", () => {
            beforeEach(() => {
                (prisma.lead.findUnique as any).mockResolvedValue({ teamId: "team-a", fullName: "Asha Rao", company: "Acme" });
                (prisma.teamMember.findMany as any).mockResolvedValue([{ userId: "caller-1" }, { userId: "caller-2" }]);
            });

            it("tells every active caller on the lead's team when a new HOT lead is queued", async () => {
                (prisma.meetingCoordinationQueue.findUnique as any).mockResolvedValue(null);
                await CallerService.ensureQueueEntry("lead-1", "HOT");

                expect(prisma.teamMember.findMany).toHaveBeenCalledWith({
                    where: { teamId: "team-a", status: "active", userId: { not: null }, user: { enterpriseRole: "CALLER" } },
                    select: { userId: true },
                });
                expect(NotificationDispatcher.send).toHaveBeenCalledTimes(2);
                expect(NotificationDispatcher.send).toHaveBeenCalledWith("caller-1", "LEAD", "Hot lead ready to call", "Asha Rao at Acme is waiting in the Calling queue.", { leadId: "lead-1", link: "/caller" });
            });

            it("tells callers when a waiting WARM lead is raised to HOT", async () => {
                (prisma.meetingCoordinationQueue.findUnique as any).mockResolvedValue({ leadId: "lead-1", status: "PENDING", priority: 0 });
                await CallerService.ensureQueueEntry("lead-1", "HOT");

                expect(NotificationDispatcher.send).toHaveBeenCalledTimes(2);
            });

            it("does not alert for a WARM lead, an already-HOT entry, or a claimed entry", async () => {
                (prisma.meetingCoordinationQueue.findUnique as any).mockResolvedValue(null);
                await CallerService.ensureQueueEntry("lead-1", "WARM");
                (prisma.meetingCoordinationQueue.findUnique as any).mockResolvedValue({ leadId: "lead-1", status: "PENDING", priority: 1 });
                await CallerService.ensureQueueEntry("lead-1", "HOT");
                (prisma.meetingCoordinationQueue.findUnique as any).mockResolvedValue({ leadId: "lead-1", status: "IN_PROGRESS", priority: 0 });
                await CallerService.ensureQueueEntry("lead-1", "HOT");

                expect(NotificationDispatcher.send).not.toHaveBeenCalled();
            });

            it("sends nothing when the team has no callers", async () => {
                (prisma.teamMember.findMany as any).mockResolvedValue([]);
                (prisma.meetingCoordinationQueue.findUnique as any).mockResolvedValue(null);
                await CallerService.ensureQueueEntry("lead-1", "HOT");

                expect(NotificationDispatcher.send).not.toHaveBeenCalled();
            });

            it("still queues the lead when the alert fails", async () => {
                (prisma.teamMember.findMany as any).mockRejectedValue(new Error("db down"));
                (prisma.meetingCoordinationQueue.findUnique as any).mockResolvedValue(null);
                await expect(CallerService.ensureQueueEntry("lead-1", "HOT")).resolves.toBeUndefined();

                expect(prisma.meetingCoordinationQueue.create).toHaveBeenCalled();
            });
        });
    });

    describe("completeTask", () => {
        it("refuses to complete a task for a lead belonging to another team", async () => {
            (prisma.lead.findFirst as any).mockResolvedValue(null);

            await expect(
                CallerService.completeTask("lead-from-team-b", "user-1", "team-a", ConversationState.CLOSED)
            ).rejects.toThrow("LEAD_NOT_FOUND");

            expect(prisma.meetingCoordinationQueue.findUnique).not.toHaveBeenCalled();
        });

        /** A lead as saved, with the filters of the caller's writes applied to it like the database does. */
        function savedLead(lead: { status: string; pipelineState: string }) {
            const stored = { id: "lead-1", teamId: "team-a", ...lead };
            const matches = ({ status, pipelineState, NOT }: any) =>
                (pipelineState === undefined || pipelineState === stored.pipelineState)
                && (status?.not === undefined || stored.status !== status.not)
                && !(NOT?.status.in.includes(stored.status.toLowerCase()));
            (prisma.lead.findFirst as any).mockImplementation(async () => ({ ...stored }));
            (prisma.lead.update as any).mockImplementation(async ({ where, data }: any) => {
                if (!matches(where)) throw Object.assign(new Error("not found"), { code: "P2025" });
                return Object.assign(stored, data);
            });
            (prisma.lead.updateMany as any).mockImplementation(async ({ where, data }: any) => {
                if (!matches(where)) return { count: 0 };
                Object.assign(stored, data);
                return { count: 1 };
            });
            (prisma.meetingCoordinationQueue.findUnique as any).mockResolvedValue({ assignedUserId: "user-1" });
            (prisma.conversationThread.findFirst as any).mockResolvedValue(null);
            (prisma.meetingCoordinationQueue.update as any).mockResolvedValue({});
            return stored as typeof stored & Record<string, unknown>;
        }
        const complete = (outcome: ConversationState, lostReason?: LostReason) =>
            CallerService.completeTask("lead-1", "user-1", "team-a", outcome, undefined, lostReason);

        it("closes the lead as lost in the caller's team, and logs who reported it", async () => {
            const lead = savedLead({ status: "REPLIED", pipelineState: "COORDINATING" });

            await complete(ConversationState.CLOSED);

            expect(lead).toMatchObject({ status: "LOST", pipelineState: "CLOSED_LOST", lostAt: expect.any(Date) });
            expect(lead).not.toHaveProperty("wonAt");
            expect(lead["leadActivities"]).toEqual({ create: expect.objectContaining({ title: "Meeting Coordination to Lost: caller marked it lost", createdBy: "user-1" }) });
            expect(prisma.lead.update).toHaveBeenCalledTimes(1);
            expect((prisma.lead.update as any).mock.calls[0][0].where).toMatchObject({ id: "lead-1", teamId: "team-a" });
        });

        // "Not Interested" must not turn an opted-out lead into a plain LOST one, which email would then send to again.
        // The status is checked inside the write, not from an earlier read, so an opt-out saved a moment ago still holds.
        it("only writes LOST where the lead is not opted out, bounced or stopped (checked in the write itself)", async () => {
            savedLead({ status: "REPLIED", pipelineState: "HOT" });

            await complete(ConversationState.CLOSED);

            expect((prisma.lead.update as any).mock.calls[0][0].where).toEqual({
                id: "lead-1",
                teamId: "team-a",
                status: { not: "WON" },
                pipelineState: "HOT",
                NOT: { status: { in: expect.arrayContaining(["dnc", "do_not_contact", "opt_out", "unsubscribed", "bounced", "stopped"]), mode: "insensitive" } },
            });
        });

        it("when the lead is opted out, still closes the pipeline but writes no status", async () => {
            const lead = savedLead({ status: "DNC", pipelineState: "HOT" });

            await complete(ConversationState.CLOSED);

            expect(lead).toMatchObject({ status: "DNC", pipelineState: "CLOSED_LOST", lostAt: expect.any(Date) });
        });

        it.each([
            { status: "WON", pipelineState: "CLOSED_WON" },
            { status: "WON", pipelineState: "HOT" },
            { status: "REPLIED", pipelineState: "CLOSED_WON" },
        ])("a won deal stays won, also when only its status or its stage says so: %o", async (won) => {
            const lead = savedLead(won);

            await complete(ConversationState.CLOSED);

            expect(lead).toEqual({ id: "lead-1", teamId: "team-a", ...won });
        });

        it("still marks a lead that is already in Lost as LOST, without logging a move", async () => {
            const lead = savedLead({ status: "REPLIED", pipelineState: "CLOSED_LOST" });

            await complete(ConversationState.CLOSED);

            expect(lead).toMatchObject({ status: "LOST", lostAt: expect.any(Date) });
            expect(lead).not.toHaveProperty("leadActivities");
        });

        it.each([
            ["an open lead", { status: "REPLIED", pipelineState: "HOT" }, "LOST"],
            ["an opted-out lead", { status: "DNC", pipelineState: "HOT" }, "DNC"],
            ["a lead already in Lost", { status: "REPLIED", pipelineState: "CLOSED_LOST" }, "LOST"],
            ["an opted-out lead already in Lost", { status: "DNC", pipelineState: "CLOSED_LOST" }, "DNC"],
        ])("saves the reason for %s, and keeps an opt-out", async (_what, saved, status) => {
            const lead = savedLead(saved);
            await complete(ConversationState.CLOSED, "NO_BUDGET");
            expect(lead).toMatchObject({ status, pipelineState: "CLOSED_LOST", lostReason: "NO_BUDGET", lostNote: null });
        });

        it("keeps the reason a lost lead already has when none is given", async () => {
            const lead = savedLead({ status: "LOST", pipelineState: "CLOSED_LOST" });
            Object.assign(lead, { lostReason: "OTHER", lostNote: "Moved abroad" });
            await complete(ConversationState.CLOSED);
            expect(lead).toMatchObject({ lostReason: "OTHER", lostNote: "Moved abroad" });
        });

        it.each([
            ["a won deal", { status: "WON", pipelineState: "CLOSED_WON" }, ConversationState.CLOSED],
            ["a won deal whose stage says lost", { status: "WON", pipelineState: "CLOSED_LOST" }, ConversationState.CLOSED],
            ["a meeting booked", { status: "REPLIED", pipelineState: "HOT" }, ConversationState.MEETING_CONFIRMED],
            ["a callback", { status: "REPLIED", pipelineState: "HOT" }, ConversationState.COORDINATING],
        ])("saves no reason for %s", async (_what, saved, outcome) => {
            const lead = savedLead(saved);
            await complete(outcome, "PRICE");
            expect(lead["lostReason"] ?? null).toBeNull();
        });

        it("moves the lead to MEETING_CONFIRMED and logs it", async () => {
            const lead = savedLead({ status: "REPLIED", pipelineState: "COORDINATING" });

            await complete(ConversationState.MEETING_CONFIRMED);

            expect(lead.pipelineState).toBe("MEETING_CONFIRMED");
            expect(lead["leadActivities"]).toEqual({ create: expect.objectContaining({ title: "Meeting Coordination to Meeting Confirmed: caller confirmed a meeting", createdBy: "user-1" }) });
        });

        it.each(["COMPLETED", "CLOSED_WON", "CLOSED_LOST"])("does not move a %s lead back to MEETING_CONFIRMED", async (pipelineState) => {
            const lead = savedLead({ status: "REPLIED", pipelineState });

            await complete(ConversationState.MEETING_CONFIRMED);

            expect(lead.pipelineState).toBe(pipelineState);
            expect(prisma.lead.update).not.toHaveBeenCalled();
        });

        it("records the call as a timestamped CALL activity on the lead, by the caller", async () => {
            (prisma.lead.findFirst as any).mockResolvedValue({ id: "lead-1" });
            (prisma.meetingCoordinationQueue.findUnique as any).mockResolvedValue({ assignedUserId: "user-1" });
            (prisma.conversationThread.findFirst as any).mockResolvedValue(null);
            (prisma.meetingCoordinationQueue.update as any).mockResolvedValue({});
            (prisma.lead.updateMany as any).mockResolvedValue({ count: 1 });

            await CallerService.completeTask("lead-1", "user-1", "team-a", ConversationState.MEETING_CONFIRMED, "Booked Thursday");

            expect(prisma.leadActivity.create).toHaveBeenCalledWith({
                data: { leadId: "lead-1", channel: "CALL", type: "CALL_REPLIED", title: "Call completed: meeting confirmed", notes: "Booked Thursday", createdBy: "user-1" },
            });
        });

        it("counts a callback or voicemail as a call made, not a conversation", async () => {
            (prisma.lead.findFirst as any).mockResolvedValue({ id: "lead-1" });
            (prisma.meetingCoordinationQueue.findUnique as any).mockResolvedValue({ assignedUserId: "user-1" });
            (prisma.conversationThread.findFirst as any).mockResolvedValue(null);
            (prisma.meetingCoordinationQueue.update as any).mockResolvedValue({});

            await CallerService.completeTask("lead-1", "user-1", "team-a", ConversationState.COORDINATING);

            expect((prisma.leadActivity.create as any).mock.calls.at(-1)[0].data.type).toBe("CALL_CONTACTED");
        });

        it("records nothing for a lead outside the caller's team", async () => {
            (prisma.lead.findFirst as any).mockResolvedValue(null);
            await expect(CallerService.completeTask("lead-x", "user-1", "team-a", ConversationState.CLOSED)).rejects.toThrow("LEAD_NOT_FOUND");
            expect(prisma.leadActivity.create).not.toHaveBeenCalled();
        });

        it("refuses to let a caller complete a colleague's already-claimed task (OPEN-233)", async () => {
            (prisma.lead.findFirst as any).mockResolvedValue({ id: "lead-1" });
            (prisma.meetingCoordinationQueue.findUnique as any).mockResolvedValue({ assignedUserId: "other-user" });

            await expect(
                CallerService.completeTask("lead-1", "user-1", "team-a", ConversationState.CLOSED)
            ).rejects.toThrow("NOT_ASSIGNED_TO_CALLER");

            expect(prisma.meetingCoordinationQueue.update).not.toHaveBeenCalled();
            expect(prisma.lead.update).not.toHaveBeenCalled();
            expect(prisma.lead.updateMany).not.toHaveBeenCalled();
        });

        it("allows completing an unclaimed (unassigned) task", async () => {
            const lead = savedLead({ status: "REPLIED", pipelineState: "HOT" });
            (prisma.meetingCoordinationQueue.findUnique as any).mockResolvedValue({ assignedUserId: null });

            await complete(ConversationState.CLOSED);

            expect(lead).toMatchObject({ status: "LOST", pipelineState: "CLOSED_LOST", lostAt: expect.any(Date) });
            expect(lead).not.toHaveProperty("wonAt");
        });
    });
});
