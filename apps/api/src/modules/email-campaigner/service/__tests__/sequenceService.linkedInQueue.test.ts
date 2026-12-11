import { describe, expect, it, vi, beforeEach } from "vitest";

const tables: Record<string, any[]> = vi.hoisted(() => ({}));
const mockDb: any = vi.hoisted(() => ({}));

vi.mock("@/lib/db", () => ({ prisma: mockDb }));
vi.mock("@/modules/email-campaigner", () => ({ emailService: { sendEmail: vi.fn() } }));
vi.mock("../googleMailboxService", () => ({ assertMailboxCanSend: vi.fn(), isSuppressed: vi.fn() }));

import { SequenceService } from "../sequenceService";

function matches(where: any = {}, row: any): boolean {
    return Object.entries(where).every(([key, condition]: [string, any]) => {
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
        findMany: vi.fn(async ({ where }: any = {}) => rows().filter((row) => matches(where, row))),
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
