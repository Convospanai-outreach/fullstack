import { beforeEach, describe, expect, it, vi } from "vitest";

const { mockGetCurrentContext, mockPrisma, mockAudit } = vi.hoisted(() => ({
    mockGetCurrentContext: vi.fn(),
    mockPrisma: { organizationPolicy: { update: vi.fn(), findUnique: vi.fn() } },
    mockAudit: vi.fn(),
}));

vi.mock("@/lib/auth", () => ({ getCurrentContext: mockGetCurrentContext }));
vi.mock("@/lib/db", () => ({ prisma: mockPrisma }));
vi.mock("@/lib/governance/audit", () => ({ audit: mockAudit }));
vi.mock("@/lib/permissions", () => ({
    Permission: { MANAGE_POLICY: "manage_policy" },
    authorizePermission: vi.fn().mockResolvedValue(undefined),
}));

import { PUT } from "./route";

describe("PUT /settings/governance", () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mockGetCurrentContext.mockResolvedValue({ userId: "user-1", teamId: "team-a" });
        mockPrisma.organizationPolicy.update.mockResolvedValue({ id: "policy-1" });
        mockPrisma.organizationPolicy.findUnique.mockResolvedValue({ aiMaskingPurchased: true });
    });

    it("records only the policy fields that were applied, not the raw request body", async () => {
        await PUT(
            new Request("http://localhost/settings/governance", {
                method: "PUT",
                body: JSON.stringify({ allowUploads: false, maxAgents: 3, apiKey: "sk-secret", note: { nested: "x".repeat(1000) } }),
            }),
        );

        expect(mockAudit).toHaveBeenCalledTimes(1);
        expect(mockAudit.mock.calls[0]![0].metadata).toEqual({ allowUploads: false, maxAgents: 3 });
    });

    it("records who lets connected AI apps see lead details, and accepts only true or false", async () => {
        const put = (value: unknown) => PUT(new Request("http://localhost/settings/governance", { method: "PUT", body: JSON.stringify({ mcpShareLeadDetails: value }) }));
        await put(true);
        expect(mockAudit.mock.calls[0]![0]).toMatchObject({ actorId: "user-1", metadata: { mcpShareLeadDetails: true } });
        await put("true");
        expect(mockPrisma.organizationPolicy.update.mock.calls[1]![0].data).toEqual({});
    });

    it("lets only a workspace that bought masking turn it on, lets any turn it off, and never lets one grant it to itself", async () => {
        const put = (body: unknown) => PUT(new Request("http://localhost/settings/governance", { method: "PUT", body: JSON.stringify(body) }));
        for (const policy of [{ aiMaskingPurchased: false }, null]) {
            mockPrisma.organizationPolicy.findUnique.mockResolvedValue(policy);
            const res = await put({ maskAiPersonalData: true, aiMaskingPurchased: true, allowUploads: false });
            expect(res.status).toBe(403);
        }
        expect(mockPrisma.organizationPolicy.update).not.toHaveBeenCalled();
        expect(mockPrisma.organizationPolicy.findUnique.mock.calls[0]![0].where).toEqual({ organizationId: "team-a" });

        await put({ maskAiPersonalData: false, aiMaskingPurchased: true });
        expect(mockPrisma.organizationPolicy.update.mock.calls[0]![0].data).toEqual({ maskAiPersonalData: false });
    });

    it("switches masking for the signed-in workspace only, records who did it, and accepts only true or false", async () => {
        const put = (value: unknown) => PUT(new Request("http://localhost/settings/governance", { method: "PUT", body: JSON.stringify({ maskAiPersonalData: value, organizationId: "team-b" }) }));
        await put(true);
        expect(mockPrisma.organizationPolicy.update.mock.calls[0]![0]).toEqual({ where: { organizationId: "team-a" }, data: { maskAiPersonalData: true } });
        expect(mockAudit.mock.calls[0]![0]).toMatchObject({ actorId: "user-1", orgId: "team-a", metadata: { maskAiPersonalData: true } });
        await put("true");
        expect(mockPrisma.organizationPolicy.update.mock.calls[1]![0].data).toEqual({});
    });

    it.each(["requiresLeadCheck", "usesStageRules", "checksMessages"])("switches %s for the signed-in workspace only, records who did it, and accepts only true or false", async (field) => {
        const put = (value: unknown) => PUT(new Request("http://localhost/settings/governance", { method: "PUT", body: JSON.stringify({ [field]: value, organizationId: "team-b" }) }));
        await put(true);
        expect(mockPrisma.organizationPolicy.update.mock.calls[0]![0]).toEqual({ where: { organizationId: "team-a" }, data: { [field]: true } });
        expect(mockAudit.mock.calls[0]![0]).toMatchObject({ actorId: "user-1", orgId: "team-a", metadata: { [field]: true } });
        await put("true");
        expect(mockPrisma.organizationPolicy.update.mock.calls[1]![0].data).toEqual({});
    });
});
