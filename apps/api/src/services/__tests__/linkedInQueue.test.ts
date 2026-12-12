import { beforeEach, describe, expect, it, vi } from "vitest";

const { db, enforceOptOut, stopEnrollmentsForLead, onLeadHumanAction } = vi.hoisted(() => ({
    db: {
        lead: { findFirst: vi.fn(), updateMany: vi.fn() },
        leadChannelStatus: { upsert: vi.fn() },
        leadActivity: { create: vi.fn(), findFirst: vi.fn(), count: vi.fn() },
        extensionStateItem: { findUnique: vi.fn(), upsert: vi.fn() },
    },
    enforceOptOut: vi.fn(),
    stopEnrollmentsForLead: vi.fn(),
    onLeadHumanAction: vi.fn(),
}));

vi.mock("@/lib/db", () => ({ prisma: db }));
vi.mock("@/modules/governance/ComplianceGuard", () => ({ complianceGuard: { enforceOptOut } }));
vi.mock("@/modules/email-campaigner/service/sequenceService", () => ({ SequenceService: { stopEnrollmentsForLead } }));
vi.mock("@/modules/inbox/replySubsequenceService", () => ({ onLeadHumanAction }));

import { applyInviteCap } from "@/services/linkedInQueue";
import { recordLinkedInEvent } from "@/services/extensionLeadCaptureService";

const steps = [
    ...Array.from({ length: 15 }, (_, n) => ({ runId: `invite-${n}`, kind: "invite" })),
    { runId: "message-1", kind: "message" },
    { runId: "visit-1", kind: "other" },
];

describe("LinkedIn weekly invitation limit", () => {
    beforeEach(() => vi.resetAllMocks());

    // The counts are asked for in order: the last 7 days, then the last day.
    const logged = (week: number, day: number) => db.leadActivity.count.mockResolvedValueOnce(week).mockResolvedValueOnce(day);

    it("shows a fifth of the default limit a day, oldest first, and every message", async () => {
        logged(0, 0);

        const result = await applyInviteCap(steps, "user-1");

        expect(result).toMatchObject({ cap: 50, heldBack: 5 });
        expect(result.steps.map((step) => step.runId)).toEqual([...Array.from({ length: 10 }, (_, n) => `invite-${n}`), "message-1", "visit-1"]);
    });

    it("counts what was already sent today and this week against the person's own limit", async () => {
        db.extensionStateItem.findUnique.mockResolvedValue({ value: { weeklyInviteCap: 20 } });
        logged(19, 0);

        const result = await applyInviteCap(steps, "user-1");

        expect(result.steps.filter((step) => step.kind === "invite")).toHaveLength(1);
        expect(result.heldBack).toBe(14);
    });

    it("holds every invitation once the week is full, but no messages", async () => {
        logged(60, 2);

        const result = await applyInviteCap(steps, "user-1");

        expect(result.steps.map((step) => step.runId)).toEqual(["message-1", "visit-1"]);
    });
});

describe("LinkedIn events logged from the extension", () => {
    const lead = { id: "lead-1", status: "CONTACTED", pipelineState: "WARM", hotAt: null, wonAt: null, lostAt: null };
    const record = (event: "accepted" | "replied" | "stop") => recordLinkedInEvent({ teamId: "team-a", userId: "user-1", leadId: "lead-1", event });

    beforeEach(() => {
        vi.resetAllMocks();
        db.lead.findFirst.mockResolvedValue(lead);
    });

    it("looks the lead up in the person's team", async () => {
        db.lead.findFirst.mockResolvedValue(null);

        await expect(record("replied")).rejects.toThrow("Lead not found");
        expect(db.lead.findFirst.mock.calls[0]![0].where).toEqual({ id: "lead-1", teamId: "team-a" });
        expect(db.leadActivity.create).not.toHaveBeenCalled();
    });

    it("records an acceptance once", async () => {
        await record("accepted");
        db.leadActivity.findFirst.mockResolvedValue({ id: "activity-1" });
        await record("accepted");

        expect(db.leadActivity.create).toHaveBeenCalledOnce();
        expect(db.leadActivity.create.mock.calls[0]![0].data).toMatchObject({ type: "LINKEDIN_INVITE_ACCEPTED", createdBy: "user-1" });
    });

    it("moves a lead who replied to HOT and stops their sequences", async () => {
        await record("replied");

        expect(db.lead.updateMany).toHaveBeenCalledWith({
            where: { id: "lead-1", teamId: "team-a", status: "CONTACTED" },
            data: expect.objectContaining({ status: "REPLIED", pipelineState: "HOT" }),
        });
        expect(stopEnrollmentsForLead).toHaveBeenCalledWith("team-a", "lead-1", "EXIT_REPLIED", expect.any(Date));
        expect(onLeadHumanAction).toHaveBeenCalledWith("team-a", "lead-1", "user-1", "buyer_signal");
    });

    it("never writes a reply over a do-not-contact status", async () => {
        db.lead.findFirst.mockResolvedValue({ ...lead, status: "DNC" });

        await record("replied");

        expect(db.lead.updateMany.mock.calls[0]?.[0].data).not.toHaveProperty("status");
    });

    it("opts the person out everywhere when they ask to stop", async () => {
        await record("stop");

        expect(enforceOptOut).toHaveBeenCalledWith("lead-1", expect.any(String));
        expect(db.leadActivity.create.mock.calls[0]![0].data).toMatchObject({ type: "LINKEDIN_OPT_OUT", createdBy: "user-1" });
    });
});
