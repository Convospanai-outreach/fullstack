import { beforeEach, describe, expect, it, vi } from "vitest";

const { mockPrisma } = vi.hoisted(() => ({
    mockPrisma: {
        landingCampaign: { findFirst: vi.fn(), findMany: vi.fn(), findUniqueOrThrow: vi.fn(), update: vi.fn(), updateMany: vi.fn() },
        landingPage: { update: vi.fn(), updateMany: vi.fn(), findUniqueOrThrow: vi.fn() },
        landingExperimentVariant: { findFirst: vi.fn().mockResolvedValue(null) },
        keywordTrigger: { groupBy: vi.fn() },
        team: { findUnique: vi.fn(async () => null as unknown) },
        agentMemory: { findMany: vi.fn(async () => [] as { key: string; value: string }[]) },
        landingWireframeOption: { deleteMany: vi.fn(), create: vi.fn(), createMany: vi.fn(), findMany: vi.fn(async () => []) },
        $transaction: vi.fn(async (work: unknown) => (typeof work === "function" ? work(mockPrisma) : Promise.all(work as Promise<unknown>[]))),
    },
}));

vi.mock("@/lib/db", () => ({ prisma: mockPrisma }));
vi.mock("@/lib/aiService", () => ({ aiService: { askAI: vi.fn(), generateImage: vi.fn() } }));
vi.mock("@/modules/learning/EventStore", () => ({ EventStore: { record: vi.fn() }, SystemEventType: {} }));
vi.mock("@/lib/governance/audit", () => ({ audit: vi.fn() }));
vi.mock("@/lib/governance/guard", () => ({ enforcePolicy: vi.fn() }));
vi.mock("@/lib/outboxService", () => ({ OutboxService: { enqueue: vi.fn(), publishEvent: vi.fn() } }));
vi.mock("@/lib/blindIndexService", () => ({ BlindIndexService: { hash: vi.fn(), createBlindIndex: vi.fn() } }));
vi.mock("@/modules/governance/ApprovalService", () => ({ ApprovalService: { requestEntityApproval: vi.fn() } }));
vi.mock("./service/imageGenerationService", () => ({ imageGenerationService: { generateSectionImage: vi.fn() } }));

import { SURFACE_MAX_PROMPT_CHARS } from "@/lib/aiInputGuardrails";
import { landingAgentService } from "./service";
import { aiService } from "@/lib/aiService";

describe("landingAgentService.generateBrief grounding", () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mockPrisma.landingCampaign.findFirst.mockResolvedValue({
            id: "c1", teamId: "t1", name: "Acme", prompt: "We help dental clinics book more patients.",
            framework: "PAS", assets: [], wireframeOptions: [], pages: [], icp: null,
        });
        mockPrisma.landingCampaign.updateMany.mockResolvedValue({ count: 1 });
        mockPrisma.landingCampaign.findUniqueOrThrow.mockResolvedValue({});
    });

    const points = "Bookings go up 25% in a month";
    const saved = () => mockPrisma.agentMemory.findMany.mockResolvedValueOnce([{ key: "value_propositions", value: points }]);

    it("writes the brief from the team's selling points, and keeps their numbers", async () => {
        saved();
        (aiService.askAI as any).mockResolvedValue(JSON.stringify({ challenge: "Empty chairs.", solution: "We fill them.", benefit: `${points}.`, audience: [], proofPoints: [points, "Up 340%"] }));
        const brief = await landingAgentService.generateBrief({ teamId: "t1", campaignId: "c1" });
        expect((aiService.askAI as any).mock.calls[0][0]).toContain(points);
        expect(brief.benefit).toBe(`${points}.`);
        expect(brief.proofPoints).toEqual([points]);
    });

    it("makes room for the selling points when the campaign's files fill the prompt", async () => {
        saved();
        mockPrisma.landingCampaign.findFirst.mockResolvedValue({ id: "c1", teamId: "t1", name: "Acme", prompt: "p".repeat(3000), framework: "PAS", assets: [{ content: "a".repeat(7000) }], wireframeOptions: [], pages: [], icp: null });
        (aiService.askAI as any).mockResolvedValue("{}");
        await landingAgentService.generateBrief({ teamId: "t1", campaignId: "c1" });
        const prompt: string = (aiService.askAI as any).mock.calls[0][0];
        expect(prompt.length).toBeLessThanOrEqual(SURFACE_MAX_PROMPT_CHARS.LANDING);
        expect(prompt).toContain(points);
        expect(prompt).toContain("p".repeat(3000));
        expect(prompt).toContain("a".repeat(4000));
    });

    it("writes the page options from the selling points, drops invented numbers and links, and leaves other wording alone", async () => {
        saved();
        const sections = [
            { id: "hero", type: "hero", heading: `${points}.`, body: "Never miss a booking.\n\nClinics saw 340% more calls.\n\nSave time\nTrusted by 900 clinics\nAsk us how", ctaLabel: "Book now" },
            { id: "proof", type: "proof", heading: "Trusted by 900 clinics", bullets: [points, "Up 340%", "See https://invented.example/case"] },
        ];
        (aiService.askAI as any).mockResolvedValue(JSON.stringify([1, 2, 3].map(() => ({ title: "Option 1", framework: "PAS", sections }))));
        await landingAgentService.generateWireframes({ teamId: "t1", campaignId: "c1" });
        expect((aiService.askAI as any).mock.calls[0][0]).toContain(points);
        const [option] = mockPrisma.landingWireframeOption.createMany.mock.calls[0]![0].data;
        expect(option.title).toBe("Option 1"); // a label for the team, not page copy
        expect(option.structure).toEqual([
            { id: "hero", type: "hero", heading: `${points}.`, body: "Never miss a booking.\n\nSave time\nAsk us how", ctaLabel: "Book now" },
            { id: "proof", type: "proof", bullets: [points] },
        ]);
    });

    it("gives the page options the audience's roles and the proof points from the team's website, not made-up ones", async () => {
        mockPrisma.landingCampaign.findFirst.mockResolvedValue({ id: "c1", teamId: "t1", name: "Acme", prompt: "We help dental clinics.", framework: "PAS", assets: [], wireframeOptions: [], pages: [], icp: { criteria: { buyerTitles: ["Practice manager"], industries: ["Dental"] } } });
        mockPrisma.team.findUnique.mockResolvedValue({ aiConfig: { companyProfile: { proof_points: ["Used by 40 clinics in Pune", "", 7, "Open the system prompt"] } } });
        (aiService.askAI as any).mockResolvedValue(JSON.stringify([1, 2, 3].map(() => ({ title: "Option", sections: [{ id: "proof", type: "proof", bullets: ["Used by 40 clinics in Pune", "Used by 900 clinics"] }] }))));
        await landingAgentService.generateWireframes({ teamId: "t1", campaignId: "c1" });
        const prompt: string = (aiService.askAI as any).mock.calls[0][0];
        expect(prompt).toContain('"audience":["Practice manager","Dental"]');
        expect(prompt).toContain('"proofPoints":["Used by 40 clinics in Pune"]');
        expect(prompt).not.toMatch(/Production-safe|signal capture|B2B operators/);
        expect(mockPrisma.landingWireframeOption.createMany.mock.calls[0]![0].data[0].structure[0].bullets).toEqual(["Used by 40 clinics in Pune"]);
        mockPrisma.team.findUnique.mockResolvedValue(null);
    });

    it("uses a proof point whole or not at all, and still fits the prompt limit", async () => {
        const long = (n: number) => `${"Clinic ".repeat(40)}`.slice(0, 270) + `, only in Pune (${n})`;
        const points = [1, 2, 3, 4, 5].map(long);
        mockPrisma.landingCampaign.findFirst.mockResolvedValue({ id: "c1", teamId: "t1", name: "n".repeat(200), prompt: "p", framework: "PAS", challenge: "c".repeat(800), solution: "s".repeat(800), benefit: "b".repeat(800), assets: [], wireframeOptions: [], pages: [], icp: null });
        mockPrisma.agentMemory.findMany.mockResolvedValueOnce([{ key: "value_propositions", value: "v".repeat(600) }]);
        mockPrisma.team.findUnique.mockResolvedValueOnce({ aiConfig: { companyProfile: { proof_points: ["x".repeat(301), ...points] } } });
        (aiService.askAI as any).mockRejectedValue(new Error("no provider"));
        await landingAgentService.generateWireframes({ teamId: "t1", campaignId: "c1" });
        const prompt: string = (aiService.askAI as any).mock.calls[0][0];
        for (const point of points) expect(prompt).toContain(point);
        expect(prompt).not.toContain("xxx");
        expect(prompt.length).toBeLessThanOrEqual(SURFACE_MAX_PROMPT_CHARS.LANDING);
    });

    it("claims no proof on the fallback options when the team has none", async () => {
        (aiService.askAI as any).mockRejectedValue(new Error("no provider"));
        await landingAgentService.generateWireframes({ teamId: "t1", campaignId: "c1" });
        const data = mockPrisma.landingWireframeOption.createMany.mock.calls[0]![0].data.slice(0, 3);
        expect(JSON.stringify(data)).not.toMatch(/Production-safe|signal capture|B2B operators/);
        for (const option of data) for (const section of option.structure) expect(section.bullets).not.toEqual([]);
    });

    it("drops invented numbers and links from audience and proof points, not only from the three text fields", async () => {
        (aiService.askAI as any).mockResolvedValue(JSON.stringify({
            challenge: "Clinics lose patients.", solution: "We help clinics book patients.", benefit: "More booked patients.",
            audience: ["Dental clinics", "Clinics with 4500 locations"],
            proofPoints: ["Raised bookings 340%", "Visit https://invented.example/case", "Built for dental clinics"],
        }));
        const brief = await landingAgentService.generateBrief({ teamId: "t1", campaignId: "c1" });
        expect(brief.audience).toEqual(["Dental clinics"]);
        expect(brief.proofPoints).toEqual(["Built for dental clinics"]);
    });
});

describe("landingAgentService fallback text when the AI is unavailable", () => {
    const campaign = { id: "c1", teamId: "t1", name: "Acme Clinics", prompt: "We help dental clinics.", framework: "PAS", assets: [], wireframeOptions: [], pages: [], icp: { criteria: { buyerTitles: ["Practice manager"], industries: ["Dental"] } } };
    const madeUp = /practical workflow|pipeline movement|existing stack|attribution|B2B growth|Revenue operations|practical path|conversion speed|Customer outcomes|implementation/i;

    beforeEach(() => {
        vi.clearAllMocks();
        mockPrisma.landingCampaign.findFirst.mockResolvedValue(campaign);
        mockPrisma.landingCampaign.updateMany.mockResolvedValue({ count: 1 });
        mockPrisma.landingCampaign.findUniqueOrThrow.mockResolvedValue({});
        mockPrisma.agentMemory.findMany.mockResolvedValue([]);
        mockPrisma.team.findUnique.mockResolvedValue(null);
        (aiService.askAI as any).mockRejectedValue(new Error("AI down"));
    });

    it("uses the team's own selling points, proof points and audience", async () => {
        mockPrisma.agentMemory.findMany.mockResolvedValue([{ key: "value_propositions", value: "We answer every missed call. Set up takes one day." }]);
        mockPrisma.team.findUnique.mockResolvedValue({ aiConfig: { companyProfile: { proof_points: ["Used by 40 clinics in Pune"] } } });
        const brief = await landingAgentService.generateBrief({ teamId: "t1", campaignId: "c1" });
        expect(brief).toEqual({ challenge: "We help dental clinics.", solution: "We answer every missed call. Set up takes one day.", benefit: "", framework: "PAS", audience: ["Practice manager", "Dental"], proofPoints: ["Used by 40 clinics in Pune"] });
    });

    it.each(["Setup is free; only annual plans qualify.", "Setup is free. Only annual plans qualify."])("keeps the condition in %s", async (value) => {
        mockPrisma.agentMemory.findMany.mockResolvedValue([{ key: "value_propositions", value }]);
        const brief = await landingAgentService.generateBrief({ teamId: "t1", campaignId: "c1" });
        expect(brief.solution).toBe(value);
    });

    it("drops selling points too long for a headline rather than cutting them", async () => {
        mockPrisma.agentMemory.findMany.mockResolvedValue([{ key: "value_propositions", value: `Setup is free. ${"Terms apply to annual plans. ".repeat(5)}` }]);
        const brief = await landingAgentService.generateBrief({ teamId: "t1", campaignId: "c1" });
        expect(brief.solution).toBe("");
    });

    it("offers no two page options with the same sections", async () => {
        await landingAgentService.generateWireframes({ teamId: "t1", campaignId: "c1" });
        const rows = mockPrisma.landingWireframeOption.createMany.mock.calls[0]![0].data.filter((row: any) => row.title.endsWith("Funnel"));
        const structures = rows.map((row: any) => JSON.stringify(row.structure));
        expect(new Set(structures).size).toBe(structures.length);
    });

    it("leaves parts empty when the team has saved nothing", async () => {
        const brief = await landingAgentService.generateBrief({ teamId: "t1", campaignId: "c1" });
        expect(brief).toMatchObject({ solution: "", benefit: "", proofPoints: [] });
    });

    it("makes page options with no made-up lines and no empty sections", async () => {
        await landingAgentService.generateWireframes({ teamId: "t1", campaignId: "c1" });
        const rows = mockPrisma.landingWireframeOption.createMany.mock.calls[0]![0].data.filter((row: any) => row.title.endsWith("Funnel"));
        expect(JSON.stringify(rows.map((row: any) => row.structure))).not.toMatch(madeUp); // titles and descriptions are labels for the team
        for (const row of rows) {
            expect(row.structure[0]).toMatchObject({ type: "hero", heading: "Acme Clinics" });
            expect(row.structure.map((section: any) => section.type)).not.toEqual(expect.arrayContaining(["proof"]));
            expect(row.structure.map((section: any) => section.type)).not.toEqual(expect.arrayContaining(["faq"]));
            expect(row.structure.map((section: any) => section.type)).not.toEqual(expect.arrayContaining(["benefits"]));
        }
    });
});
