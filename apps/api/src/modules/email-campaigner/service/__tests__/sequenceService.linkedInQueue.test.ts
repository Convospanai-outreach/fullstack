import { describe, expect, it, vi, beforeEach } from "vitest";

const tables: Record<string, any[]> = vi.hoisted(() => ({}));
const mockDb: any = vi.hoisted(() => ({}));

vi.mock("@/lib/db", () => ({ prisma: mockDb }));
vi.mock("@/modules/email-campaigner", () => ({ emailService: { sendEmail: vi.fn() } }));
vi.mock("../googleMailboxService", () => ({ assertMailboxCanSend: vi.fn(), isSuppressed: vi.fn() }));

import { SequenceService } from "../sequenceService";
import { countHeldEmails } from "../heldEmails";

function matches(where: any = {}, row: any): boolean {
    return Object.entries(where).every(([key, condition]: [string, any]) => {
        if (key === "OR") return condition.some((part: any) => matches(part, row));
        if (condition && typeof condition === "object") {
            if ("in" in condition) return condition.in.includes(row[key]);
            if ("not" in condition) return row[key] !== condition.not;
            return matches(condition, row[key] ?? {});
        }
        return row[key] === condition;
    });
}

function table(name: string) {
    const rows = () => tables[name] ?? [];
    return {
        findMany: vi.fn(async ({ where, skip = 0, take }: any = {}) => rows().filter((row) => matches(where, row)).slice(skip, take ? skip + take : undefined)),
        count: vi.fn(async ({ where }: any = {}) => rows().filter((row) => matches(where, row)).length),
        findFirst: vi.fn(async ({ where }: any = {}) => rows().find((row) => matches(where, row)) ?? null),
        updateMany: vi.fn(async ({ where, data }: any) => {
            const found = rows().filter((row) => matches(where, row));
            found.forEach((row) => Object.assign(row, data));
            return { count: found.length };
        }),
    };
}

function seed(lead: Record<string, unknown> = {}, body = "Hi Jane") {
    const person = {
        id: "lead-1", status: "CONTACTED", pipelineState: "COLD", fullName: "Jane Doe", company: "Acme",
        linkedIn: "https://www.linkedin.com/in/jane-doe/", ...lead,
    };
    const enrollment = { status: "MANUAL_REVIEW", campaign: { ownerId: "user-1" }, sequence: { name: "Outbound" } };
    tables["sequenceStepRun"] = [{
        id: "run-li", teamId: "team-1", leadId: "lead-1", status: "AWAITING_MANUAL_REVIEW",
        step: { stepType: "LI_INVITE", body }, lead: person, enrollment,
    }];
    tables["sequenceEnrollment"] = [{ id: "enrollment-1", teamId: "team-1", leadId: "lead-1", status: "MANUAL_REVIEW" }];
    tables["task"] = [{ id: "task-1", teamId: "team-1", leadId: "lead-1", sequenceStepRunId: "run-li", status: "TODO" }];
    // db() refuses a client without these, even when the call under test never reads them.
    tables["campaignSequence"] = [];
    tables["sequenceStep"] = [];
    tables["message"] = [];
    tables["whatsAppMessage"] = [];
    for (const name of Object.keys(tables)) mockDb[name] = table(name);
}

const list = () => SequenceService.listDueLinkedInSteps("team-1", "user-1");
const find = () => SequenceService.findDueLinkedInStep("team-1", "run-li", "user-1");

describe("LinkedIn queue and do-not-contact", () => {
    beforeEach(() => vi.clearAllMocks());

    it.each(["DNC", "DO_NOT_CONTACT", "OPT_OUT", "UNSUBSCRIBED"])("neither lists nor opens a step for a %s lead", async (status) => {
        seed({ status });

        expect(await list()).toEqual([]);
        expect(await find()).toBeNull();
    });

    it.each([{ status: "REPLIED" }, { status: "MEETING_BOOKED" }, { pipelineState: "MEETING_CONFIRMED" }])(
        "leaves out a lead the sequence would stop for: %o",
        async (lead) => {
            seed(lead);

            expect(await list()).toEqual([]);
            expect(await find()).toBeNull();
        },
    );

    it("keeps a step whose lead only has a dead email address", async () => {
        seed({ status: "BOUNCED" });

        expect(await list()).toHaveLength(1);
        expect(await find()).not.toBeNull();
    });

    it("closes the waiting step and its task when the lead's sequences are stopped", async () => {
        seed();

        await SequenceService.stopEnrollmentsForLead("team-1", "lead-1", "EXIT_DO_NOT_CONTACT");

        expect(tables["sequenceStepRun"]![0]).toMatchObject({ status: "SKIPPED_EXITED" });
        expect(tables["task"]![0]).toMatchObject({ status: "DONE" });
    });
});

describe("LinkedIn queue merge fields", () => {
    it("fills the step's merge fields for the person", async () => {
        seed({}, "Hi {{firstName}}, saw {{company}} is hiring");

        expect((await list())[0]).toMatchObject({ message: "Hi Jane, saw Acme is hiring", missingFields: [] });
    });

    it("names a field the person has no value for", async () => {
        seed({ company: "" }, "Hi {{firstName}} at {{company}}");

        expect((await list())[0]).toMatchObject({ message: "Hi Jane at {{company}}", missingFields: ["company"] });
    });
});

describe("LinkedIn queue eligibility", () => {
    it("finds an eligible step waiting behind more than 200 that are not", async () => {
        seed();
        const [eligible] = tables["sequenceStepRun"]!;
        const stopped = Array.from({ length: 201 }, (_, n) => ({ ...eligible, id: `old-${n}`, lead: { ...eligible.lead, status: "DNC" } }));
        tables["sequenceStepRun"]!.unshift(...stopped);

        expect((await list()).map((step) => step.runId)).toEqual(["run-li"]);
    });

    it("leaves out a bounced lead who has replied since enrolling", async () => {
        seed({ status: "BOUNCED" });
        tables["message"] = [{ id: "m-1", leadId: "lead-1", direction: "INBOUND" }];
        mockDb.message = table("message");

        expect(await list()).toEqual([]);
        expect(await find()).toBeNull();
    });

    it("treats a field named like an object property as unknown", async () => {
        seed({}, "Hi {{constructor}}");

        expect((await list())[0]).toMatchObject({ message: "Hi {{constructor}}", missingFields: ["constructor"] });
    });
});

describe("stopping a lead's sequences", () => {
    it("closes a held email too, and stops counting held rows of ended enrollments", async () => {
        seed();
        tables["sequenceStepRun"]!.push({ id: "run-held", teamId: "team-1", leadId: "lead-1", status: "AWAITING_TOKEN_APPROVAL", enrollment: { status: "MANUAL_REVIEW" } });
        tables["sequenceStepRun"]!.push({ id: "run-old", teamId: "team-1", leadId: "lead-2", status: "AWAITING_TOKEN_APPROVAL", enrollment: { status: "EXITED" } });

        expect(await countHeldEmails("team-1")).toBe(1);
        await SequenceService.stopEnrollmentsForLead("team-1", "lead-1", "EXIT_DO_NOT_CONTACT");

        expect(tables["sequenceStepRun"]![1]).toMatchObject({ status: "SKIPPED_EXITED" });
    });

    it("is not undone by a step being marked done at the same moment", async () => {
        seed();
        const [run] = tables["sequenceStepRun"]!;
        Object.assign(run, { enrollmentId: "enrollment-1", step: { stepType: "LI_INVITE", stepOrder: 1 } });
        run.enrollment = { id: "enrollment-1", sequenceId: "sequence-1", teamId: "team-1", leadId: "lead-1", lead: run.lead };
        mockDb.sequenceEdge = { count: vi.fn(async () => 0) };
        // The stop arrives after completion has claimed the step, while it is looking up what comes next.
        mockDb.sequenceStep.findFirst = vi.fn(async () => {
            await SequenceService.stopEnrollmentsForLead("team-1", "lead-1", "EXIT_DO_NOT_CONTACT");
            return { id: "step-2", stepType: "LI_CHAT", stepOrder: 2 };
        });
        mockDb.sequenceStepRun.create = vi.fn(async ({ data }: any) => {
            const row = { id: "run-next", ...data };
            tables["sequenceStepRun"]!.push(row);
            return row;
        });
        mockDb.sequenceEnrollment.update = vi.fn(async ({ data }: any) => Object.assign(tables["sequenceEnrollment"]![0], data));

        await SequenceService.completeManualRun("team-1", "run-li");

        expect(tables["sequenceEnrollment"]![0]).toMatchObject({ status: "EXITED" });
        expect(tables["sequenceStepRun"]!.filter((row) => row.status === "SCHEDULED")).toEqual([]);
    });
});

describe("LinkedIn follow-ups and acceptance", () => {
    const sentAt = new Date("2026-12-01T10:00:00Z");
    const followUp = (acceptances: { leadId: string }[]) => {
        seed();
        const [run] = tables["sequenceStepRun"]!;
        Object.assign(run, { enrollmentId: "enrollment-1", step: { stepType: "LI_CHAT", body: "Thanks for connecting" } });
        // Saved in upper case, as the sequence builder writes it.
        tables["sequenceStepRun"]!.push({
            id: "run-invite", teamId: "team-1", leadId: "lead-1", enrollmentId: "enrollment-1", status: "COMPLETED",
            step: { stepType: "LI_INVITE" }, updatedAt: sentAt,
        });
        mockDb.leadActivity = { findMany: vi.fn(async () => acceptances) };
    };

    it("says when the invitation was sent until it is recorded as accepted", async () => {
        followUp([]);

        expect((await list())[0]).toMatchObject({ kind: "message", invitedAt: sentAt });
    });

    it("says nothing once it is accepted", async () => {
        followUp([{ leadId: "lead-1" }]);

        expect((await list())[0]).toMatchObject({ kind: "message", invitedAt: null });
    });
});

describe("LinkedIn invitations held by the weekly limit", () => {
    beforeEach(() => vi.clearAllMocks());

    it("don't take up the list, so a newer message is still shown", async () => {
        seed();
        const [invite] = tables["sequenceStepRun"]!;
        tables["sequenceStepRun"] = [
            ...Array.from({ length: 250 }, (_, n) => ({ ...invite, id: `invite-${n}` })),
            { ...invite, id: "message", step: { stepType: "LI_CHAT", body: "Hi" } },
        ];
        const queue = { inviteSlots: 1, heldRunIds: [] as string[], truncated: false };

        const steps = await SequenceService.listDueLinkedInSteps("team-1", "user-1", queue);

        expect(steps.map((step) => step.runId)).toEqual(["invite-0", "message"]);
        expect(queue.heldRunIds).toHaveLength(249);
        expect(queue.truncated).toBe(false);
    });

    it("says when there are more steps than the list holds", async () => {
        seed();
        const [invite] = tables["sequenceStepRun"]!;
        tables["sequenceStepRun"] = Array.from({ length: 201 }, (_, n) => ({ ...invite, id: `invite-${n}` }));
        const queue = { inviteSlots: 500, heldRunIds: [] as string[], truncated: false };

        expect(await SequenceService.listDueLinkedInSteps("team-1", "user-1", queue)).toHaveLength(200);
        expect(queue.truncated).toBe(true);
    });
});
