import { beforeEach, describe, expect, it, vi } from "vitest";

const { mockGetCurrentContext, mockAuthorizeRole, mockPrisma } = vi.hoisted(() => ({
    mockGetCurrentContext: vi.fn(),
    mockAuthorizeRole: vi.fn(),
    mockPrisma: {
        campaign: { create: vi.fn(), findMany: vi.fn() },
        lead: { updateMany: vi.fn(), findMany: vi.fn().mockResolvedValue([]), update: vi.fn() },
        iCP: { findFirst: vi.fn() },
        $executeRaw: vi.fn((strings: string[], ...values: unknown[]) => Promise.resolve({ sql: strings.join("?"), values })),
        $transaction: vi.fn((ops: Promise<unknown>[]) => Promise.all(ops)),
    },
}));

vi.mock("@/lib/auth", () => ({ getCurrentContext: mockGetCurrentContext }));
vi.mock("@/lib/permissions", () => ({
    authorizeRole: mockAuthorizeRole,
    TeamRole: { MEMBER: "MEMBER", VIEWER: "VIEWER" },
}));
vi.mock("@/lib/db", () => ({ prisma: mockPrisma }));

import { POST } from "./route";

function postRequest(body: unknown) {
    return new Request("http://localhost/api/campaigns", {
        method: "POST",
        body: JSON.stringify(body),
    }) as any;
}

describe("POST /api/campaigns", () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mockGetCurrentContext.mockResolvedValue({ userId: "user-1", teamId: "team-a" });
        mockAuthorizeRole.mockResolvedValue(undefined);
        mockPrisma.campaign.create.mockResolvedValue({ id: "campaign-1", name: "Recover WARM leads" });
        mockPrisma.iCP.findFirst.mockResolvedValue({ id: "icp-1", teamId: "team-a", criteria: {} });
    });

    it("stores the chosen strategies and the objective in aiConfig", async () => {
        const res = await POST(postRequest({ name: "Daily", icpId: "icp-1", strategies: ["S3", "S11"], objective: "Build trust" }));

        expect(res.status).toBe(201);
        expect(mockPrisma.campaign.create).toHaveBeenCalledWith({
            data: expect.objectContaining({ aiConfig: { strategies: ["S3", "S11"], goal: "Build trust" } }),
        });
    });

    it("refuses a strategy that is not available, without creating the campaign", async () => {
        const res = await POST(postRequest({ name: "Daily", icpId: "icp-1", strategies: ["S2"] }));

        expect(res.status).toBe(400);
        expect(mockPrisma.campaign.create).not.toHaveBeenCalled();
    });

    it("sets no aiConfig when no strategy is chosen", async () => {
        await POST(postRequest({ name: "Plain", icpId: "icp-1" }));

        expect(mockPrisma.campaign.create.mock.calls[0]![0].data).not.toHaveProperty("aiConfig");
    });

    it("persists sourcePipelineStage when creating a stage-targeted campaign, scoring attached leads against the ICP", async () => {
        mockPrisma.lead.findMany.mockResolvedValue([
            { id: "lead-1", jobTitle: "VP Sales", enrichedData: null },
            { id: "lead-2", jobTitle: "AE", enrichedData: null },
        ]);

        await POST(postRequest({ name: "Recover WARM leads", sourcePipelineStage: "WARM", leads: ["lead-1", "lead-2"], icpId: "icp-1" }));

        expect(mockPrisma.campaign.create).toHaveBeenCalledWith({
            data: expect.objectContaining({ sourcePipelineStage: "WARM", icpId: "icp-1" }),
        });
        expect(mockPrisma.lead.findMany).toHaveBeenCalledWith({
            where: { id: { in: ["lead-1", "lead-2"] }, teamId: "team-a" },
            select: { id: true, jobTitle: true, location: true, domain: true, enrichedData: true },
        });
        expect(mockPrisma.lead.updateMany).toHaveBeenCalledWith({
            where: { id: { in: ["lead-1", "lead-2"] }, teamId: "team-a" },
            data: { campaignId: mockPrisma.campaign.create.mock.calls[0]![0].data.id },
        });
        expect(mockPrisma.campaign.create.mock.calls[0]![0].data.id).toEqual(expect.any(String));
        // One database-side merge of enrichedData.icpFit per lead.
        const writes = mockPrisma.$executeRaw.mock.calls;
        expect(writes.map((w) => w.find((v) => v === "lead-1" || v === "lead-2"))).toEqual(["lead-1", "lead-2"]);
        for (const w of writes) expect((w[0] as string[]).join("?")).toContain("'{icpFit}'");
    });

    it("leaves sourcePipelineStage unset for a plain campaign", async () => {
        await POST(postRequest({ name: "Plain campaign", icpId: "icp-1" }));

        expect(mockPrisma.campaign.create).toHaveBeenCalledWith({
            data: expect.objectContaining({ sourcePipelineStage: undefined }),
        });
    });

    it("rejects campaign creation when icpId is missing", async () => {
        const res = await POST(postRequest({ name: "No ICP campaign" }));

        expect(res.status).toBe(400);
        expect(mockPrisma.campaign.create).not.toHaveBeenCalled();
    });

    it("rejects campaign creation when icpId doesn't belong to the team", async () => {
        mockPrisma.iCP.findFirst.mockResolvedValue(null);

        const res = await POST(postRequest({ name: "Bad ICP campaign", icpId: "icp-other-team" }));

        expect(res.status).toBe(400);
        expect(mockPrisma.campaign.create).not.toHaveBeenCalled();
    });

    it("persists draftGenerationMode when BATCH is requested and rejects unknown modes", async () => {
        await POST(postRequest({ name: "Batch campaign", icpId: "icp-1", draftGenerationMode: "BATCH" }));
        expect(mockPrisma.campaign.create).toHaveBeenCalledWith({
            data: expect.objectContaining({ draftGenerationMode: "BATCH" }),
        });

        mockPrisma.campaign.create.mockClear();
        const res = await POST(postRequest({ name: "Bad mode", icpId: "icp-1", draftGenerationMode: "TURBO" }));
        expect(res.status).toBe(400);
        expect(mockPrisma.campaign.create).not.toHaveBeenCalled();
    });
});
