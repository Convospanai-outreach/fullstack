import { beforeEach, describe, expect, it, vi } from "vitest";

const { db, enforceOptOut, stopEnrollmentsForLead, onLeadHumanAction, findDueLinkedInStep, completeManualRun } = vi.hoisted(() => ({
    findDueLinkedInStep: vi.fn(),
    completeManualRun: vi.fn(),
    db: {
        lead: { findFirst: vi.fn(), updateMany: vi.fn(), update: vi.fn() },
        leadChannelStatus: { upsert: vi.fn() },
        leadActivity: { create: vi.fn(), findFirst: vi.fn(), findMany: vi.fn(), count: vi.fn() },
        extensionStateItem: { findUnique: vi.fn(), upsert: vi.fn() },
    },
    enforceOptOut: vi.fn(),
    stopEnrollmentsForLead: vi.fn(),
    onLeadHumanAction: vi.fn(),
}));

vi.mock("@/lib/db", () => ({ prisma: db }));
vi.mock("@/modules/governance/ComplianceGuard", () => ({ complianceGuard: { enforceOptOut } }));
vi.mock("@/modules/email-campaigner/service/sequenceService", () => ({ SequenceService: { stopEnrollmentsForLead, findDueLinkedInStep, completeManualRun } }));
vi.mock("@/modules/inbox/replySubsequenceService", () => ({ onLeadHumanAction }));

import { inviteSlots, recentLinkedInContacts } from "@/services/linkedInQueue";
import { completeLinkedInStep, recordLinkedInEvent } from "@/services/extensionLeadCaptureService";

describe("LinkedIn weekly invitation limit", () => {
    beforeEach(() => vi.resetAllMocks());

    // The counts are asked for in order: the last 7 days, then the last day.
    const logged = (week: number, day: number) => db.leadActivity.count.mockResolvedValueOnce(week).mockResolvedValueOnce(day);

    it("allows a fifth of the default limit a day", async () => {
        logged(0, 0);

        expect(await inviteSlots("user-1")).toEqual({ cap: 50, left: 10 });
    });

    it("counts what was already sent today and this week against the person's own limit", async () => {
        db.extensionStateItem.findUnique.mockResolvedValue({ value: { weeklyInviteCap: 20 } });
        logged(19, 0);

        expect(await inviteSlots("user-1")).toEqual({ cap: 20, left: 1 });
    });

    it("has nothing left once the week is full", async () => {
        logged(60, 2);

        expect(await inviteSlots("user-1")).toEqual({ cap: 50, left: 0 });
    });
});

describe("LinkedIn events logged from the extension", () => {
    const lead = { id: "lead-1", status: "CONTACTED", pipelineState: "WARM", hotAt: null, wonAt: null, lostAt: null };
    const record = (event: "accepted" | "replied" | "stop") => recordLinkedInEvent({ teamId: "team-a", userId: "user-1", leadId: "lead-1", event });

    beforeEach(() => {
        vi.resetAllMocks();
        db.lead.findFirst.mockResolvedValue(lead);
    });

    it("leaves no reply marker behind when stopping the sequences fails, so it can be retried", async () => {
        stopEnrollmentsForLead.mockRejectedValue(new Error("db down"));

        await expect(record("replied")).rejects.toThrow("db down");

        expect(db.leadChannelStatus.upsert).not.toHaveBeenCalled();
        expect(db.leadActivity.create).not.toHaveBeenCalled();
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
            where: { id: "lead-1", teamId: "team-a", status: "CONTACTED", pipelineState: "WARM" },
            data: expect.objectContaining({ status: "REPLIED", pipelineState: "HOT" }),
        });
        expect(stopEnrollmentsForLead).toHaveBeenCalledWith("team-a", "lead-1", "EXIT_REPLIED", expect.any(Date));
        expect(onLeadHumanAction).toHaveBeenCalledWith("team-a", "lead-1", "user-1", "buyer_signal");
    });

    it("leaves an opted-out lead as it is when a reply is logged", async () => {
        db.lead.findFirst.mockResolvedValue({ ...lead, status: "OPT_OUT" });

        await record("replied");

        expect(db.lead.updateMany).not.toHaveBeenCalled();
    });

    it("doesn't claim success when closing the sequences and tasks fails", async () => {
        stopEnrollmentsForLead.mockRejectedValue(new Error("tasks not written"));

        await expect(record("stop")).rejects.toThrow("tasks not written");
        expect(stopEnrollmentsForLead).toHaveBeenCalledWith("team-a", "lead-1", "EXIT_DO_NOT_CONTACT", expect.any(Date));
    });

    it("leaves the stage alone when the lead moved on since it was read", async () => {
        await record("replied");

        expect(db.lead.updateMany.mock.calls[0]![0].where).toMatchObject({ pipelineState: "WARM" });
    });

    it("logs a retried reply once but still stops the sequences", async () => {
        db.leadActivity.findFirst.mockResolvedValue({ id: "activity-1" });

        await record("replied");

        expect(db.leadActivity.create).not.toHaveBeenCalled();
        expect(stopEnrollmentsForLead).toHaveBeenCalled();
    });

    it("opts the person out everywhere when they ask to stop", async () => {
        await record("stop");

        expect(enforceOptOut).toHaveBeenCalledWith("lead-1", expect.any(String));
        expect(db.leadActivity.create.mock.calls[0]![0].data).toMatchObject({ type: "LINKEDIN_OPT_OUT", createdBy: "user-1" });
    });
});

describe("marking a LinkedIn step done again", () => {
    beforeEach(() => vi.resetAllMocks());

    it("logs one invitation for the step, however often it is ticked off", async () => {
        findDueLinkedInStep.mockResolvedValue({ leadId: "lead-1", action: "Send invitation", reachesPerson: true, kind: "invite" });
        completeManualRun.mockResolvedValue({ resumed: false });
        db.lead.findFirst.mockResolvedValue({ id: "lead-1", status: "CONTACTED", channelStatuses: [], emails: [] });
        db.lead.update.mockResolvedValue({ id: "lead-1", status: "CONTACTED" });
        const done = () => completeLinkedInStep({ teamId: "team-a", userId: "user-1", runId: "run-1" });

        await done();
        expect(db.leadActivity.create.mock.calls[0]![0].data.metadata).toMatchObject({ kind: "invite", runId: "run-1" });

        db.leadActivity.findFirst.mockResolvedValue({ id: "activity-1" });
        await done();
        expect(db.leadActivity.create).toHaveBeenCalledOnce();
    });
});

describe("people recently contacted on LinkedIn", () => {
    beforeEach(() => vi.resetAllMocks());

    const at = (day: number) => new Date(`2026-12-${String(day).padStart(2, "0")}T09:00:00.000Z`);
    const outreach = (kind: string | undefined, day = 10) => ({ type: "LINKEDIN_OUTREACH_DONE", createdAt: at(day), metadata: kind ? { kind } : null });
    const event = (type: string, day: number) => ({ type, createdAt: at(day), metadata: null });
    // The newest outreach is the row itself; its history holds everything this person logged on the lead.
    const row = (leadId: string, kind: string | undefined, history: unknown[] = []) => ({
        leadId,
        createdAt: at(10),
        metadata: kind ? { kind } : null,
        lead: { fullName: "Jane Doe", company: "Acme", linkedIn: "https://www.linkedin.com/in/jane-doe", leadActivities: [outreach(kind), ...history] },
    });

    it("asks only for what this person did in this team, newest per lead, without those who replied", async () => {
        db.leadActivity.findMany.mockResolvedValue([]);

        await recentLinkedInContacts("user-1", "team-a", new Date("2026-12-12T00:00:00.000Z"));

        expect(db.leadActivity.findMany.mock.calls[0]![0]).toMatchObject({
            where: {
                createdBy: "user-1",
                type: "LINKEDIN_OUTREACH_DONE",
                createdAt: { gte: new Date("2026-11-12T00:00:00.000Z") },
                lead: {
                    teamId: "team-a",
                    linkedIn: { not: null },
                    channelStatuses: { none: { channel: "LINKEDIN", status: "REPLIED" } },
                    // Do-not-contact is left out before the limit. A bounced email doesn't stop LinkedIn.
                    NOT: { status: { in: ["dnc", "do_not_contact", "opt_out", "unsubscribed"], mode: "insensitive" } },
                },
            },
            orderBy: { createdAt: "desc" },
            distinct: ["leadId"],
            take: 1000,
        });
        // Only this person's own log: a teammate's acceptance or reply says nothing about their invitation.
        expect(db.leadActivity.findMany.mock.calls[0]![0].select.lead.select.leadActivities.where).toEqual({
            createdBy: "user-1",
            type: { in: ["LINKEDIN_OUTREACH_DONE", "LINKEDIN_INVITE_ACCEPTED", "LINKEDIN_REPLIED"] },
        });
    });

    it("offers Accepted only for a known invitation that isn't logged as accepted", async () => {
        db.leadActivity.findMany.mockResolvedValue([
            row("invited", "invite"),
            row("accepted", "invite", [event("LINKEDIN_INVITE_ACCEPTED", 11)]),
            row("messaged", "message"),
            row("invited-then-messaged", "message", [outreach("invite", 2)]),
            row("unknown", undefined),
        ]);

        const contacts = await recentLinkedInContacts("user-1", "team-a");

        expect(contacts.map((contact) => [contact.leadId, contact.kind, contact.canAccept])).toEqual([
            ["invited", "invite", true],
            ["accepted", "invite", false],
            ["messaged", "message", false],
            ["invited-then-messaged", "message", true],
            ["unknown", "contact", false],
        ]);
        expect(contacts[0]).toEqual({
            leadId: "invited", name: "Jane Doe", company: "Acme", profileUrl: "https://www.linkedin.com/in/jane-doe",
            kind: "invite", contactedAt: "2026-12-10T09:00:00.000Z", canAccept: true,
        });
    });

    it("leaves out a reply logged after the last outreach, even once a recapture reset the status", async () => {
        db.leadActivity.findMany.mockResolvedValue([
            row("replied", "invite", [event("LINKEDIN_REPLIED", 11)]),
            row("messaged-since", "message", [event("LINKEDIN_REPLIED", 5)]),
        ]);

        expect((await recentLinkedInContacts("user-1", "team-a")).map((contact) => contact.leadId)).toEqual(["messaged-since"]);
    });
});
