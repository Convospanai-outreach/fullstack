import { beforeEach, describe, expect, it, vi } from "vitest";

const { mockGetCurrentContext, mockPrisma, mockAuthorizeRole, rescoreIcpLeads, clearOrphanedFit } = vi.hoisted(() => ({
    mockGetCurrentContext: vi.fn(),
    mockPrisma: {
        campaign: { updateMany: vi.fn(), findFirst: vi.fn(), deleteMany: vi.fn() },
        iCP: { findFirst: vi.fn() },
    },
    mockAuthorizeRole: vi.fn(),
    rescoreIcpLeads: vi.fn(),
    clearOrphanedFit: vi.fn(),
}));

vi.mock("@/lib/auth", () => ({ getCurrentContext: mockGetCurrentContext }));
vi.mock("@/lib/prisma", () => ({ prisma: mockPrisma }));
vi.mock("@/modules/icp-builder/service/icpFit", () => ({ rescoreIcpLeads, clearOrphanedFit }));
vi.mock("@/lib/permissions", () => ({
    TeamRole: { OWNER: "owner", ADMIN: "admin", MEMBER: "member", VIEWER: "viewer" },
    authorizeRole: mockAuthorizeRole,
}));

function patchRequest(body: unknown) {
    return new Request("http://localhost/api/dashboard/campaigns/campaign-1", {
        method: "PATCH",
        body: JSON.stringify(body),
    }) as any;
}

function paramsFor(id: string) {
    return { params: Promise.resolve({ id }) };
}

describe("/dashboard/campaigns/[id] - requires auth and is scoped to the caller's team", () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mockGetCurrentContext.mockResolvedValue({ userId: "user-1", teamId: "team-1" });
        mockAuthorizeRole.mockResolvedValue(undefined);
        rescoreIcpLeads.mockResolvedValue(0);
    });

    describe("PATCH", () => {
        it("rejects a caller below MEMBER role (this route had no role check at all before the fix)", async () => {
            const { APIError } = await import("@/lib/apiResponse");
            mockAuthorizeRole.mockRejectedValueOnce(new APIError("Insufficient permissions", 403));
            const { PATCH } = await import("./route");

            const response = await PATCH(patchRequest({ name: "x" }), paramsFor("campaign-1"));

            expect(response.status).toBe(403);
            expect(mockPrisma.campaign.updateMany).not.toHaveBeenCalled();
        });

        it("rejects an unauthenticated caller", async () => {
            mockGetCurrentContext.mockResolvedValue({ userId: null, teamId: null });
            const { PATCH } = await import("./route");

            const response = await PATCH(patchRequest({ name: "x" }), paramsFor("campaign-1"));

            expect(response.status).toBe(401);
            expect(mockPrisma.campaign.updateMany).not.toHaveBeenCalled();
        });

        it("rejects updating a campaign belonging to another team", async () => {
            mockPrisma.campaign.updateMany.mockResolvedValue({ count: 0 });
            const { PATCH } = await import("./route");

            const response = await PATCH(patchRequest({ name: "x" }), paramsFor("campaign-from-team-b"));

            expect(response.status).toBe(404);
            expect(mockPrisma.campaign.updateMany).toHaveBeenCalledWith({
                where: { id: "campaign-from-team-b", teamId: "team-1" },
                data: { name: "x" },
            });
        });

        it("strips id/teamId/ownerId from the update payload (mass-assignment guard)", async () => {
            mockPrisma.campaign.updateMany.mockResolvedValue({ count: 1 });
            mockPrisma.campaign.findFirst.mockResolvedValue({ id: "campaign-1", name: "x" });
            const { PATCH } = await import("./route");

            await PATCH(
                patchRequest({ name: "x", id: "attacker-id", teamId: "attacker-team", ownerId: "attacker-user" }),
                paramsFor("campaign-1")
            );

            expect(mockPrisma.campaign.updateMany).toHaveBeenCalledWith({
                where: { id: "campaign-1", teamId: "team-1" },
                data: { name: "x" },
            });
        });

        it("writes only the editable fields", async () => {
            mockPrisma.campaign.updateMany.mockResolvedValue({ count: 1 });
            const { PATCH } = await import("./route");

            await PATCH(
                patchRequest({
                    name: "x",
                    description: null,
                    status: "active",
                    draftGenerationMode: "BATCH",
                    aiConfig: {},
                    completedCount: 99,
                }),
                paramsFor("campaign-1")
            );

            expect(mockPrisma.campaign.updateMany).toHaveBeenCalledWith({
                where: { id: "campaign-1", teamId: "team-1" },
                data: { name: "x", description: null },
            });
        });

        it("rejects a body with no editable field", async () => {
            const { PATCH } = await import("./route");

            const response = await PATCH(patchRequest({ status: "active" }), paramsFor("campaign-1"));

            expect(response.status).toBe(400);
            expect(mockPrisma.campaign.updateMany).not.toHaveBeenCalled();
        });
    });

    describe("PATCH icpId: stored lead fit follows the campaign's ICP", () => {
        beforeEach(() => {
            mockPrisma.campaign.findFirst.mockResolvedValue({ id: "campaign-1", icpId: "icp-old" });
            mockPrisma.campaign.updateMany.mockResolvedValue({ count: 1 });
            mockPrisma.iCP.findFirst.mockResolvedValue({ id: "icp-new" });
        });

        async function patch(body: unknown) {
            const { PATCH } = await import("./route");
            return PATCH(patchRequest(body), paramsFor("campaign-1"));
        }

        it("rescores against the new ICP", async () => {
            expect((await patch({ icpId: "icp-new" })).status).toBe(200);
            expect(rescoreIcpLeads).toHaveBeenCalledWith("team-1", "icp-new");
            expect(clearOrphanedFit).not.toHaveBeenCalled();
        });

        it("clears the fit when the ICP is removed", async () => {
            expect((await patch({ icpId: null })).status).toBe(200);
            expect(clearOrphanedFit).toHaveBeenCalledWith(mockPrisma, "team-1");
            expect(rescoreIcpLeads).not.toHaveBeenCalled();
        });

        it("does nothing when icpId is not sent", async () => {
            await patch({ name: "x" });
            expect(rescoreIcpLeads).not.toHaveBeenCalled();
            expect(clearOrphanedFit).not.toHaveBeenCalled();
        });

        // The campaign row is saved first, so sending the same value again is how a failed refit is retried.
        it("retries a failed clear when the same removal is sent again", async () => {
            mockPrisma.campaign.findFirst.mockResolvedValue({ id: "campaign-1", icpId: null });
            clearOrphanedFit.mockRejectedValueOnce(new Error("db"));
            await expect(patch({ icpId: null })).rejects.toThrow("db");
            expect((await patch({ icpId: null })).status).toBe(200);
            expect(clearOrphanedFit).toHaveBeenCalledTimes(2);
        });

        it("rescores again when the current ICP is sent again", async () => {
            mockPrisma.campaign.findFirst.mockResolvedValue({ id: "campaign-1", icpId: "icp-new" });
            await patch({ icpId: "icp-new" });
            expect(rescoreIcpLeads).toHaveBeenCalledWith("team-1", "icp-new");
        });

        it("still saves the campaign when the background rescore fails", async () => {
            vi.spyOn(console, "error").mockImplementation(() => {});
            rescoreIcpLeads.mockRejectedValueOnce(new Error("db"));
            expect((await patch({ icpId: "icp-new" })).status).toBe(200);
        });

        it("rejects an ICP that is not the team's", async () => {
            mockPrisma.iCP.findFirst.mockResolvedValue(null);
            expect((await patch({ icpId: "icp-of-team-b" })).status).toBe(404);
            expect(mockPrisma.iCP.findFirst).toHaveBeenCalledWith({
                where: { id: "icp-of-team-b", teamId: "team-1" },
                select: { id: true },
            });
            expect(mockPrisma.campaign.updateMany).not.toHaveBeenCalled();
        });

        it("rejects a Prisma operator object in place of an id", async () => {
            expect((await patch({ icpId: { set: "icp-of-team-b" } })).status).toBe(400);
            expect(mockPrisma.campaign.updateMany).not.toHaveBeenCalled();
        });
    });

    describe("DELETE", () => {
        it("rejects a caller below ADMIN role (this route had no role check at all before the fix)", async () => {
            const { APIError } = await import("@/lib/apiResponse");
            mockAuthorizeRole.mockRejectedValueOnce(new APIError("Insufficient permissions", 403));
            const { DELETE } = await import("./route");

            const response = await DELETE(new Request("http://localhost") as any, paramsFor("campaign-1"));

            expect(response.status).toBe(403);
            expect(mockPrisma.campaign.deleteMany).not.toHaveBeenCalled();
        });

        it("rejects an unauthenticated caller", async () => {
            mockGetCurrentContext.mockResolvedValue({ userId: null, teamId: null });
            const { DELETE } = await import("./route");

            const response = await DELETE(new Request("http://localhost") as any, paramsFor("campaign-1"));

            expect(response.status).toBe(401);
            expect(mockPrisma.campaign.deleteMany).not.toHaveBeenCalled();
        });

        it("scopes the delete to the caller's team", async () => {
            mockPrisma.campaign.deleteMany.mockResolvedValue({ count: 1 });
            const { DELETE } = await import("./route");

            await DELETE(new Request("http://localhost") as any, paramsFor("campaign-1"));

            expect(mockPrisma.campaign.deleteMany).toHaveBeenCalledWith({
                where: { id: "campaign-1", teamId: "team-1" },
            });
        });
    });
});
