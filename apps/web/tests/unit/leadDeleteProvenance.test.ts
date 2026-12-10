import { beforeEach, describe, expect, it, vi } from "vitest";

const { mockPrisma, mockDelete, mockAllowed } = vi.hoisted(() => ({ mockPrisma: {}, mockDelete: vi.fn(), mockAllowed: vi.fn(async () => true) }));

// The deletion rules are shared with apps/api and tested there (routes/leads/leadDeleteProvenance.test.ts).
vi.mock("../../../../packages/db/leadDeletion", () => ({ deleteLeadsWithRecords: mockDelete }));
vi.mock("@/lib/db", () => ({ prisma: mockPrisma }));
vi.mock("@/lib/auth", () => ({ getCurrentContext: async () => ({ teamId: "team-1", userId: "user-1" }) }));

vi.mock("@/lib/permissions", () => ({ checkTeamPermission: mockAllowed, TeamRole: { MEMBER: "member" } }));

import { DELETE } from "@/app/api/leads/[id]/route";
import { bulkService } from "@/modules/bulk/service/BulkService";

const del = () => DELETE(new Request("http://localhost/api/leads/lead-1"), { params: Promise.resolve({ id: "lead-1" }) });
const bulk = () => bulkService.deleteResources("lead", ["lead-1"], "team-1");

describe.each([["DELETE /api/leads/[id]", del], ["bulkService.deleteResources", bulk]])("%s", (_name, deleteLead) => {
    beforeEach(() => {
        vi.clearAllMocks();
        mockDelete.mockResolvedValue({ count: 1, blocked: [] });
    });

    it("deletes through the shared rules, scoped to the caller's team", async () => {
        await deleteLead();
        expect(mockDelete).toHaveBeenCalledWith(mockPrisma, "team-1", ["lead-1"], expect.any(Function));
    });
});

describe("DELETE /api/leads/[id] as a viewer", () => {
    it("403s and deletes nothing", async () => {
        vi.clearAllMocks();
        mockAllowed.mockResolvedValueOnce(false);

        const res = await del();

        expect(res.status).toBe(403);
        expect(mockDelete).not.toHaveBeenCalled();
    });
});

describe("an opted-out lead with no email", () => {
    beforeEach(() => mockDelete.mockResolvedValue({ count: 0, blocked: ["lead-1"] }));

    it("answers 409 with the reason", async () => {
        const res = await del();
        expect(res.status).toBe(409);
        expect((await res.json()).error).toContain("opted out");
    });

    it("rejects from the bulk service", async () => {
        await expect(bulk()).rejects.toMatchObject({ statusCode: 409 });
    });
});
