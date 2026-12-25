import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/db", () => ({
    prisma: {
        lead: {
            findFirst: vi.fn(),
            update: vi.fn(),
            aggregate: vi.fn(),
        },
        task: {
            create: vi.fn(),
            findMany: vi.fn(),
        },
    },
}));

import { prisma } from "@/lib/db";
import { PipelineService } from "../PipelineService";

describe("PipelineService", () => {
    beforeEach(() => {
        vi.clearAllMocks();
    });

    describe("moveLead", () => {
        it("throws when the lead doesn't belong to the team", async () => {
            (prisma.lead.findFirst as any).mockResolvedValue(null);

            await expect(
                PipelineService.moveLead("team-1", "lead-1", "WARM")
            ).rejects.toThrow("Lead not found");
            expect(prisma.lead.update).not.toHaveBeenCalled();
        });

        it("rejects an unrecognized stage", async () => {
            await expect(
                PipelineService.moveLead("team-1", "lead-1", "QUALIFIED" as any)
            ).rejects.toThrow("Invalid pipeline stage");
            expect(prisma.lead.findFirst).not.toHaveBeenCalled();
        });

        it("updates the stage and its date on a forward move, only over the stage it read, and logs who moved it", async () => {
            (prisma.lead.findFirst as any).mockResolvedValue({ id: "lead-1", teamId: "team-1", status: "REPLIED", pipelineState: "COLD" });
            (prisma.lead.update as any).mockResolvedValue({ id: "lead-1" });

            await PipelineService.moveLead("team-1", "lead-1", "WARM", undefined, "user-1");

            expect(prisma.lead.update).toHaveBeenCalledWith({
                where: { id: "lead-1", teamId: "team-1", pipelineState: "COLD" },
                data: {
                    pipelineState: "WARM",
                    pipelineStateChangedAt: expect.any(Date),
                    leadActivities: { create: expect.objectContaining({ title: "Cold to Warm: moved on the board", createdBy: "user-1" }) },
                },
            });
        });

        it("applies dealValue on a forward move", async () => {
            (prisma.lead.findFirst as any).mockResolvedValue({ id: "lead-1", teamId: "team-1", pipelineState: "HOT" });
            (prisma.lead.update as any).mockResolvedValue({ id: "lead-1" });

            await PipelineService.moveLead("team-1", "lead-1", "COORDINATING", 5000);

            const data = (prisma.lead.update as any).mock.calls[0][0].data;
            expect(data.pipelineState).toBe("COORDINATING");
            expect(data.value).toBe(5000);
        });

        it("rejects a backward move", async () => {
            (prisma.lead.findFirst as any).mockResolvedValue({ id: "lead-1", teamId: "team-1", pipelineState: "HOT" });

            await expect(
                PipelineService.moveLead("team-1", "lead-1", "WARM")
            ).rejects.toMatchObject({
                status: 409,
                message: "This lead is in Hot, so it cannot move to Warm. You can move it to: Meeting Coordination, Meeting Confirmed, Completed.",
            });
            expect(prisma.lead.update).not.toHaveBeenCalled();
        });

        it("rejects moving a lead already at the terminal COMPLETED stage", async () => {
            (prisma.lead.findFirst as any).mockResolvedValue({ id: "lead-1", teamId: "team-1", pipelineState: "COMPLETED" });

            await expect(
                PipelineService.moveLead("team-1", "lead-1", "COMPLETED")
            ).rejects.toMatchObject({ status: 409, message: "This lead is already in Completed. It can no longer move on the board." });
            expect(prisma.lead.update).not.toHaveBeenCalled();
        });

        it("reopens a lost lead as Hot, with its status back to REPLIED", async () => {
            (prisma.lead.findFirst as any).mockResolvedValue({ id: "lead-1", teamId: "team-1", status: "LOST", pipelineState: "CLOSED_LOST", hotAt: new Date() });
            (prisma.lead.update as any).mockResolvedValue({ id: "lead-1" });

            await PipelineService.moveLead("team-1", "lead-1", "HOT", undefined, "user-1");

            const { where, data } = (prisma.lead.update as any).mock.calls[0][0];
            // The status in the filter: an opt-out saved in between is not overwritten.
            expect(where).toEqual({ id: "lead-1", teamId: "team-1", pipelineState: "CLOSED_LOST", status: "LOST" });
            expect(data).toMatchObject({ pipelineState: "HOT", status: "REPLIED", lostAt: null, lostReason: null, lostNote: null, leadActivities: { create: { title: "Lost to Hot: reopened by the team" } } });
        });

        it("keeps an opted-out status when a lost lead is reopened", async () => {
            (prisma.lead.findFirst as any).mockResolvedValue({ id: "lead-1", teamId: "team-1", status: "DNC", pipelineState: "CLOSED_LOST" });
            (prisma.lead.update as any).mockResolvedValue({ id: "lead-1" });

            await PipelineService.moveLead("team-1", "lead-1", "HOT");

            expect((prisma.lead.update as any).mock.calls[0][0].data).not.toHaveProperty("status");
        });

        it("a lost lead can only be reopened as Hot", async () => {
            (prisma.lead.findFirst as any).mockResolvedValue({ id: "lead-1", teamId: "team-1", status: "LOST", pipelineState: "CLOSED_LOST" });

            await expect(PipelineService.moveLead("team-1", "lead-1", "COORDINATING"))
                .rejects.toThrow("This lead is in Lost, so it cannot move to Meeting Coordination. You can move it to: Hot.");
        });

        it("says so when the lead changed while it was being moved", async () => {
            (prisma.lead.findFirst as any).mockResolvedValue({ id: "lead-1", teamId: "team-1", pipelineState: "COLD" });
            (prisma.lead.update as any).mockRejectedValue(Object.assign(new Error("not found"), { code: "P2025" }));

            await expect(PipelineService.moveLead("team-1", "lead-1", "WARM"))
                .rejects.toMatchObject({ status: 409, message: "This lead was changed a moment ago. Reload the page and try again." });
        });
    });

    describe("getPipelineStats", () => {
        it("sums lead value scoped to the team", async () => {
            (prisma.lead.aggregate as any).mockResolvedValue({ _sum: { value: 12500 } });

            const stats = await PipelineService.getPipelineStats("team-1");

            expect(prisma.lead.aggregate).toHaveBeenCalledWith({
                where: { teamId: "team-1" },
                _sum: { value: true },
            });
            expect(stats).toEqual({ totalValue: 12500 });
        });

        it("returns 0 when there are no leads", async () => {
            (prisma.lead.aggregate as any).mockResolvedValue({ _sum: { value: null } });

            const stats = await PipelineService.getPipelineStats("team-1");

            expect(stats).toEqual({ totalValue: 0 });
        });
    });

    describe("createTask", () => {
        it("creates a task scoped to the team and user", async () => {
            (prisma.lead.findFirst as any).mockResolvedValue({ id: "lead-1" });
            (prisma.task.create as any).mockResolvedValue({ id: "task-1" });

            await PipelineService.createTask({
                teamId: "team-1",
                userId: "user-1",
                leadId: "lead-1",
                title: "Call the lead",
                description: "Follow up",
                priority: "HIGH",
                dueDate: "2026-08-20T00:00:00.000Z",
            });

            expect(prisma.lead.findFirst).toHaveBeenCalledWith({
                where: { id: "lead-1", teamId: "team-1" },
                select: { id: true },
            });
            expect(prisma.task.create).toHaveBeenCalledWith({
                data: expect.objectContaining({
                    teamId: "team-1",
                    userId: "user-1",
                    leadId: "lead-1",
                    title: "Call the lead",
                    dueDate: new Date("2026-08-20T00:00:00.000Z"),
                }),
            });
        });

        it("creates a task with no leadId without checking lead ownership", async () => {
            (prisma.task.create as any).mockResolvedValue({ id: "task-1" });

            await PipelineService.createTask({
                teamId: "team-1",
                userId: "user-1",
                title: "Generic follow-up",
            });

            expect(prisma.lead.findFirst).not.toHaveBeenCalled();
            expect(prisma.task.create).toHaveBeenCalled();
        });

        it("rejects a leadId that belongs to a different team", async () => {
            (prisma.lead.findFirst as any).mockResolvedValue(null);

            await expect(
                PipelineService.createTask({
                    teamId: "team-1",
                    userId: "user-1",
                    leadId: "lead-from-team-2",
                    title: "Steal a lead",
                })
            ).rejects.toThrow("Lead not found");
            expect(prisma.task.create).not.toHaveBeenCalled();
        });
    });

    describe("getTasks", () => {
        it("scopes to the team and optionally a lead and a status", async () => {
            (prisma.task.findMany as any).mockResolvedValue([]);

            await PipelineService.getTasks("team-1", "lead-1", "TODO");

            expect(prisma.task.findMany).toHaveBeenCalledWith(expect.objectContaining({
                where: { teamId: "team-1", leadId: "lead-1", status: "TODO" },
                orderBy: { createdAt: "desc" },
                take: 200,
            }));
        });

        // The lead can opt out after the task was made, so this is read with the list.
        it.each([["DNC", true], ["unsubscribed", true], ["BOUNCED", false], ["NEW", false]])("says whether a lead who is %s may not be contacted", async (status, doNotContact) => {
            (prisma.task.findMany as any).mockResolvedValue([{ id: "t1", lead: { id: "lead-1", fullName: "Ravi", status } }, { id: "t2", lead: null }]);

            expect(await PipelineService.getTasks("team-1")).toEqual([{ id: "t1", lead: { id: "lead-1", fullName: "Ravi", doNotContact } }, { id: "t2", lead: null }]);
        });

        it("omits leadId from the filter when not provided", async () => {
            (prisma.task.findMany as any).mockResolvedValue([]);

            await PipelineService.getTasks("team-1");

            expect(prisma.task.findMany).toHaveBeenCalledWith(expect.objectContaining({
                where: { teamId: "team-1" },
                orderBy: { createdAt: "desc" },
                take: 200,
            }));
        });
    });
});
