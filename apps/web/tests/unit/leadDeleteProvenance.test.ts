import { beforeEach, describe, expect, it, vi } from "vitest";

const { mockPrisma } = vi.hoisted(() => ({
    mockPrisma: {
        lead: { deleteMany: vi.fn() },
        leadDataSource: { deleteMany: vi.fn() },
        $transaction: vi.fn(),
    },
}));

vi.mock("@/lib/db", () => ({ prisma: mockPrisma }));
vi.mock("@/lib/auth", () => ({ getCurrentContext: async () => ({ teamId: "team-1", userId: "user-1" }) }));

import { DELETE } from "@/app/api/leads/[id]/route";
import { bulkService } from "@/modules/bulk/service/BulkService";

const paths: [string, () => Promise<unknown>][] = [
    [
        "DELETE /api/leads/[id]",
        () => DELETE(new Request("http://localhost/api/leads/lead-1"), { params: Promise.resolve({ id: "lead-1" }) }),
    ],
    ["bulkService.deleteResources", () => bulkService.deleteResources("lead", ["lead-1"], "team-1")],
];

describe.each(paths)("%s", (_name, deleteLead) => {
    beforeEach(() => {
        vi.clearAllMocks();
        mockPrisma.leadDataSource.deleteMany.mockReturnValue("provenance-delete");
        mockPrisma.lead.deleteMany.mockReturnValue("lead-delete");
        mockPrisma.$transaction.mockResolvedValue([{ count: 1 }, { count: 1 }]);
    });

    it("removes team-scoped provenance rows before the lead, in one transaction", async () => {
        await deleteLead();

        expect(mockPrisma.leadDataSource.deleteMany).toHaveBeenCalledWith({
            where: { leadId: { in: ["lead-1"] }, lead: { teamId: "team-1" } },
        });
        expect(mockPrisma.$transaction).toHaveBeenCalledWith(["provenance-delete", "lead-delete"]);
    });
});
