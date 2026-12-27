import { beforeEach, describe, expect, it, vi } from "vitest";

const mockDb = vi.hoisted(() => {
    const db: any = {
        team: { findUnique: vi.fn() },
        agentMemory: { findMany: vi.fn(async () => [] as { key: string; value: string }[]) },
        iCP: { findFirst: vi.fn() },
        campaign: { create: vi.fn() },
        campaignSequence: { create: vi.fn() },
        sequenceStep: { createMany: vi.fn() },
    };
    db.$transaction = vi.fn(async (fn: any) => fn(db));
    return db;
});
vi.mock("@/lib/db", () => ({ prisma: mockDb }));

import { DRIP_PLAYBOOKS, recommendDripPlaybooks } from "../dripPlaybooks";
import { createDripDraft, DripInputError } from "../dripDraft";

describe("recommendDripPlaybooks", () => {
    it("returns every playbook, best first", () => {
        const r = recommendDripPlaybooks({}, null);
        expect(r).toHaveLength(DRIP_PLAYBOOKS.length);
        expect(r.map((x) => x.score)).toEqual([...r.map((x) => x.score)].sort((a, b) => b - a));
    });

    it("puts proposal follow-up first for a quote-based consultancy", () => {
        const r = recommendDripPlaybooks({ industry_vertical: "B2B consulting", pricing_model: "Custom quote per project", cta_language: ["Book a call"] });
        expect(r[0]!.kind).toBe("proposalFollowUp");
        expect(r.find((x) => x.kind === "noShowRecovery")!.score).toBeGreaterThan(0);
    });

    it("recommends resource nurture and link follow-up when the site offers downloads", () => {
        const r = recommendDripPlaybooks({ cta_language: ["Download the guide"] }, { buyerTitles: ["Head of Marketing"] });
        const score = (k: string) => r.find((x) => x.kind === k)!.score;
        expect(score("b2bNurture")).toBeGreaterThan(score("proposalFollowUp"));
        expect(score("linkClickFollowUp")).toBeGreaterThan(0);
    });

    it("has unique kinds, and only manual playbooks are non-automatic", () => {
        expect(new Set(DRIP_PLAYBOOKS.map((p) => p.kind)).size).toBe(DRIP_PLAYBOOKS.length);
        for (const p of DRIP_PLAYBOOKS) expect(p.trigger.automatic).toBe(p.trigger.kind !== "manual");
    });

    it("recommends event reminders for a webinar site and trial nudges for a SaaS trial", () => {
        const score = (r: ReturnType<typeof recommendDripPlaybooks>, k: string) => r.find((x) => x.kind === k)!.score;
        const event = recommendDripPlaybooks({ cta_language: ["Register for the webinar"] });
        expect(score(event, "eventReminders")).toBeGreaterThan(0);
        expect(score(recommendDripPlaybooks({}), "eventReminders")).toBe(0);
        const saas = recommendDripPlaybooks({ industry_vertical: "B2B SaaS", cta_language: ["Start free trial"] });
        expect(score(saas, "trialOnboarding")).toBeGreaterThan(0);
        expect(score(recommendDripPlaybooks({ industry_vertical: "Dental clinic" }), "trialOnboarding")).toBe(0);
    });

    it("every playbook stops on reply, booking and unsubscribe", () => {
        for (const p of DRIP_PLAYBOOKS) expect(p.exits).toEqual(expect.arrayContaining(["replied", "meeting_booked", "unsubscribed"]));
    });
});

describe("createDripDraft", () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mockDb.team.findUnique.mockResolvedValue({
            aiConfig: { calendarLink: "https://cal.example.com/me", companyProfile: { company_name: "Acme", value_proposition: "We fix leaky funnels" } },
        });
        mockDb.iCP.findFirst.mockResolvedValue({ id: "icp1", criteria: { buyerTitles: ["Founder"] } });
        mockDb.campaign.create.mockResolvedValue({ id: "c1" });
        mockDb.campaignSequence.create.mockResolvedValue({ id: "s1" });
    });

    const writer = vi.fn(async () => JSON.stringify({ subject: "Hi", body: "Hello there\n\nSecond paragraph" }));

    it("saves a draft sequence with timed steps and links only from team URLs", async () => {
        const out = await createDripDraft(
            { teamId: "t1", userId: "u1", kind: "welcome", links: { assetUrl: "https://acme.test/guide.pdf", assetLabel: "Get the guide" } },
            writer,
        );
        expect(out).toEqual({ campaignId: "c1", sequenceId: "s1", emails: 4 });
        expect(mockDb.campaign.create.mock.calls[0]![0].data).toMatchObject({ teamId: "t1", status: "draft", icpId: "icp1" });
        expect(mockDb.campaignSequence.create.mock.calls[0]![0].data.status).toBe("DRAFT");
        const steps = mockDb.sequenceStep.createMany.mock.calls[0]![0].data;
        expect(steps.map((s: any) => s.delayDays)).toEqual([0, 2, 4, 7]);
        expect(steps[0].body).toContain('href="https://acme.test/guide.pdf"');
        expect(steps[1].body).not.toContain("href"); // reply CTA carries no link
        expect(steps[2].body).toContain('href="https://cal.example.com/me"'); // booking from the saved calendar link
    });

    it("leaves out the link when the team gave none", async () => {
        mockDb.team.findUnique.mockResolvedValue({ aiConfig: {} });
        await createDripDraft({ teamId: "t1", userId: "u1", kind: "welcome" }, writer);
        const steps = mockDb.sequenceStep.createMany.mock.calls[0]![0].data;
        expect(steps.every((s: any) => !s.body.includes("href"))).toBe(true);
    });

    it("ignores non-http links", async () => {
        await createDripDraft({ teamId: "t1", userId: "u1", kind: "welcome", links: { assetUrl: "javascript:alert(1)" } }, writer);
        expect(mockDb.sequenceStep.createMany.mock.calls[0]![0].data[0].body).not.toContain("javascript:");
    });

    it("saves nothing when a model reply is unusable", async () => {
        await expect(createDripDraft({ teamId: "t1", userId: "u1", kind: "welcome" }, async () => "not json")).rejects.toThrow();
        expect(mockDb.campaign.create).not.toHaveBeenCalled();
    });

    it("gives the writer the team's selling points and keeps the numbers in them", async () => {
        mockDb.agentMemory.findMany.mockResolvedValueOnce([{ key: "value_propositions", value: "We cut outreach time by 70%" }]);
        const claiming = vi.fn(async (_prompt: string) => JSON.stringify({ subject: "Hi", body: "We cut outreach time by 70%.\n\nOur clients saw 340% more replies." }));
        await createDripDraft({ teamId: "t1", userId: "u1", kind: "welcome" }, claiming);
        for (const [prompt] of claiming.mock.calls) expect(prompt).toContain("We cut outreach time by 70%");
        const body: string = mockDb.sequenceStep.createMany.mock.calls[0]![0].data[0].body;
        expect(body).toContain("70%");
        expect(body).not.toContain("340%");
    });

    it("allows the selling points even when there is no company profile", async () => {
        mockDb.team.findUnique.mockResolvedValue({ aiConfig: {} });
        const plain = vi.fn(async (_prompt: string) => JSON.stringify({ subject: "Hi", body: "Hello" }));
        await createDripDraft({ teamId: "t1", userId: "u1", kind: "welcome" }, plain);
        expect(plain.mock.calls[0]![0]).toContain("don't claim anything about the business.");
        mockDb.agentMemory.findMany.mockResolvedValueOnce([{ key: "value_propositions", value: "Same-day setup" }]);
        await createDripDraft({ teamId: "t1", userId: "u1", kind: "welcome" }, plain);
        expect(plain.mock.calls.at(-1)![0]).toMatch(/don't claim anything about the business beyond the selling points\.\n.*Same-day setup/);
    });

    it("drops invented statistics and links from the model's email before saving", async () => {
        const inventing = vi.fn(async () => JSON.stringify({
            subject: "Hi",
            body: "We fix leaky funnels.\n\nOur clients saw 340% more replies. See https://invented.example/case for proof.\n\nWant to talk?",
        }));
        await createDripDraft({ teamId: "t1", userId: "u1", kind: "welcome" }, inventing);
        const body: string = mockDb.sequenceStep.createMany.mock.calls[0]![0].data[0].body;
        expect(body).toContain("We fix leaky funnels");
        expect(body).toContain("Want to talk");
        expect(body).not.toContain("340");
        expect(body).not.toContain("invented.example");
    });

    it("does not treat the prompt's own rules (e.g. 150 words) as facts the model may cite", async () => {
        const w = vi.fn(async () => JSON.stringify({ subject: "Hi", body: "We fix leaky funnels.\n\nOver 150 customers trust us.\n\nWant to talk?" }));
        await createDripDraft({ teamId: "t1", userId: "u1", kind: "welcome" }, w);
        const body: string = mockDb.sequenceStep.createMany.mock.calls[0]![0].data[0].body;
        expect(body).toContain("We fix leaky funnels");
        expect(body).not.toContain("150");
    });

    it("falls back to the playbook name when the subject is entirely ungrounded", async () => {
        await createDripDraft({ teamId: "t1", userId: "u1", kind: "welcome" }, async () => JSON.stringify({ subject: "Get 500% more replies", body: "We fix leaky funnels." }));
        const subject: string = mockDb.sequenceStep.createMany.mock.calls[0]![0].data[0].subject;
        expect(subject).not.toContain("500");
        expect(subject.length).toBeGreaterThan(0);
    });

    it("saves nothing when nothing grounded is left of an email", async () => {
        await expect(createDripDraft({ teamId: "t1", userId: "u1", kind: "welcome" }, async () => JSON.stringify({ subject: "Hi", body: "We lifted revenue 900% at https://x.example/y." }))).rejects.toThrow();
        expect(mockDb.campaign.create).not.toHaveBeenCalled();
    });

    it("rejects an unknown playbook", async () => {
        await expect(createDripDraft({ teamId: "t1", userId: "u1", kind: "nope" }, writer)).rejects.toBeInstanceOf(DripInputError);
    });
});
