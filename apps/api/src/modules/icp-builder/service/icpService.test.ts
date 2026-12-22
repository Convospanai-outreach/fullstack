import { beforeEach, describe, expect, it, vi } from "vitest";

const { mockPrisma } = vi.hoisted(() => ({
    mockPrisma: {
        $executeRaw: vi.fn(),
        lead: { findMany: vi.fn().mockResolvedValue([]) },
        iCP: {
            findFirst: vi.fn(),
            updateMany: vi.fn(),
            deleteMany: vi.fn(),
        },
    },
}));

vi.mock("@/lib/db", () => ({ prisma: mockPrisma }));

import { icpService } from "./icpService";

describe("icpService - cross-tenant scoping (OPEN-227)", () => {
    beforeEach(() => vi.clearAllMocks());

    describe("update", () => {
        it("scopes the actual update by teamId, not just a pre-check", async () => {
            mockPrisma.iCP.updateMany.mockResolvedValue({ count: 1 });
            mockPrisma.iCP.findFirst.mockResolvedValue({ id: "icp-1", teamId: "team-a", name: "Updated" });

            await icpService.update("team-a", "icp-1", { name: "Updated" });

            expect(mockPrisma.iCP.updateMany).toHaveBeenCalledWith({
                where: { id: "icp-1", teamId: "team-a" },
                data: { name: "Updated" },
            });
        });

        it("refuses to update an ICP belonging to a different team (cross-tenant IDOR)", async () => {
            mockPrisma.iCP.updateMany.mockResolvedValue({ count: 0 });

            const result = await icpService.update("team-a", "icp-from-team-b", { name: "Hijacked" });

            expect(result).toBeNull();
            expect(mockPrisma.iCP.findFirst).not.toHaveBeenCalled();
        });

        it.each([
            ["keeps the ticked must-haves when the save does not name them", { role: "CFO" }, { role: "CFO", mustHaves: ["industry"] }],
            ["takes the must-haves the save names, an empty list too", { role: "CFO", mustHaves: [] }, { role: "CFO", mustHaves: [] }],
        ])("%s", async (_name, criteria, stored) => {
            mockPrisma.iCP.updateMany.mockResolvedValue({ count: 1 });
            mockPrisma.iCP.findFirst.mockResolvedValue({ id: "icp-1", teamId: "team-a", criteria: { role: "CEO", mustHaves: ["industry"] } });

            await icpService.update("team-a", "icp-1", { criteria });

            expect(mockPrisma.iCP.findFirst).toHaveBeenCalledWith({ where: { id: "icp-1", teamId: "team-a" } });
            expect(mockPrisma.iCP.updateMany.mock.calls[0]![0].data).toEqual({ criteria: stored });
        });
    });

    describe("delete", () => {
        it("scopes the actual delete by teamId, not just a pre-check", async () => {
            mockPrisma.iCP.deleteMany.mockResolvedValue({ count: 1 });

            const result = await icpService.delete("team-a", "icp-1");

            expect(result).toBe(true);
            expect(mockPrisma.iCP.deleteMany).toHaveBeenCalledWith({
                where: { id: "icp-1", teamId: "team-a" },
            });
        });

        it("refuses to delete an ICP belonging to a different team (cross-tenant IDOR)", async () => {
            mockPrisma.iCP.deleteMany.mockResolvedValue({ count: 0 });

            const result = await icpService.delete("team-a", "icp-from-team-b");

            expect(result).toBe(false);
        });
    });
});
