import { beforeEach, describe, expect, it, vi } from "vitest";

const { mockAuthorizeApiKey, mockPrisma } = vi.hoisted(() => ({
    mockAuthorizeApiKey: vi.fn(),
    mockPrisma: {
        lead: { update: vi.fn(), findFirst: vi.fn() },
        campaign: { findFirst: vi.fn() },
    },
}));
const rescore = vi.hoisted(() => vi.fn());
vi.mock("@/modules/icp-builder/service/icpFit", () => ({ rescoreIcpLeads: rescore }));

vi.mock("@/lib/apiAuth", () => ({ authorizeApiKey: mockAuthorizeApiKey }));
vi.mock("@/lib/db", () => ({ prisma: mockPrisma }));
vi.mock("@/lib/apiRateLimit", () => ({
    checkApiRateLimit: vi.fn().mockResolvedValue({ success: true }),
    rateLimitResponse: vi.fn(),
}));

import { PATCH } from "./route";

function apiKeyAuth(teamId = "team-a") {
    return { ok: true, context: { keyId: "key-a", teamId, scopes: ["leads:write"] } };
}

function jsonRequest(body: any) {
    return new Request("http://localhost/v1/leads/lead-1", { method: "PATCH", body: JSON.stringify(body) }) as any;
}

function params(id: string) {
    return { params: Promise.resolve({ id }) };
}

describe("PATCH /v1/leads/[id] - field allowlisting", () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mockAuthorizeApiKey.mockResolvedValue(apiKeyAuth());
        mockPrisma.lead.update.mockResolvedValue({ id: "lead-1" });
    });

    it("strips system-managed and ownership fields from an update payload", async () => {
        await PATCH(jsonRequest({
            status: "CONTACTED",
            leadScore: 9999,
            intentScore: 1.0,
            isEnriched: true,
            pipelineState: "HOT",
            wonAt: "2026-01-01T00:00:00.000Z",
            consentObtained: true,
            campaignId: "campaign-victim",
            teamId: "team-victim",
            id: "some-other-id",
        }), params("lead-1"));

        expect(mockPrisma.lead.update).toHaveBeenCalledWith({
            where: { id: "lead-1", teamId: "team-a" },
            data: { status: "CONTACTED", consentObtained: true },
        });
    });

    it("passes through only known-safe fields", async () => {
        await PATCH(jsonRequest({ fullName: "New Name", value: 500 }), params("lead-1"));

        expect(mockPrisma.lead.update).toHaveBeenCalledWith({
            where: { id: "lead-1", teamId: "team-a" },
            data: { fullName: "New Name", value: 500 },
        });
    });
});

describe("PATCH /v1/leads/[id] - ICP fit", () => {
    it("rescores the lead when a field the score reads changes", async () => {
        vi.clearAllMocks();
        mockAuthorizeApiKey.mockResolvedValue(apiKeyAuth());
        mockPrisma.lead.update.mockResolvedValue({ id: "lead-1", campaignId: "c1" });
        mockPrisma.campaign.findFirst.mockResolvedValue({ icpId: "icp-1" });
        await PATCH(jsonRequest({ jobTitle: "CFO" }), params("lead-1"));
        expect(rescore).toHaveBeenCalledWith("team-a", "icp-1", ["lead-1"]);
    });

    it("still reports the saved edit when rescoring fails", async () => {
        vi.clearAllMocks();
        mockAuthorizeApiKey.mockResolvedValue(apiKeyAuth());
        mockPrisma.lead.update.mockResolvedValue({ id: "lead-1", campaignId: "c1" });
        mockPrisma.campaign.findFirst.mockResolvedValue({ icpId: "icp-1" });
        rescore.mockRejectedValue(new Error("db down"));
        expect((await PATCH(jsonRequest({ jobTitle: "CFO" }), params("lead-1"))).status).toBe(200);
    });

    it("returns the lead with its new fit", async () => {
        vi.clearAllMocks();
        mockAuthorizeApiKey.mockResolvedValue(apiKeyAuth());
        mockPrisma.lead.update.mockResolvedValue({ id: "lead-1", campaignId: "c1", icpFitScore: 10 });
        mockPrisma.lead.findFirst.mockResolvedValue({ id: "lead-1", campaignId: "c1", icpFitScore: 90 });
        mockPrisma.campaign.findFirst.mockResolvedValue({ icpId: "icp-1" });
        rescore.mockResolvedValue(1);
        const res = await PATCH(jsonRequest({ jobTitle: "CFO" }), params("lead-1"));
        expect(await res.json()).toMatchObject({ icpFitScore: 90 });
        expect(mockPrisma.lead.findFirst).toHaveBeenCalledWith({ where: { id: "lead-1", teamId: "team-a" } });
    });
});
