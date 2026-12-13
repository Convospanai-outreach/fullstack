import { beforeEach, describe, expect, it, vi } from "vitest";

// A failed fit write after the campaign was created returned 500 and left the campaign behind,
// so a retry made a duplicate.
const { db } = vi.hoisted(() => ({
    db: {
        iCP: { findFirst: vi.fn() },
        campaign: { create: vi.fn() },
        lead: { findMany: vi.fn(), updateMany: vi.fn() },
        $executeRaw: vi.fn(),
        $transaction: vi.fn(),
    },
}));
vi.mock("@/lib/auth", () => ({ getCurrentContext: vi.fn(async () => ({ userId: "user-1", teamId: "team-1" })) }));
vi.mock("@/lib/permissions", () => ({ authorizeRole: vi.fn(async () => undefined), TeamRole: { MEMBER: "member" } }));
vi.mock("@/lib/db", () => ({ prisma: db }));

import { POST } from "@/app/api/campaigns/route";

const post = (leads?: string[]) =>
    POST(new Request("http://localhost/api/campaigns", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: "Q1", icpId: "icp-1", ...(leads ? { leads } : {}) }),
    }) as never);

describe("POST /api/campaigns", () => {
    beforeEach(() => {
        vi.clearAllMocks();
        db.iCP.findFirst.mockResolvedValue({ id: "icp-1", criteria: {} });
        db.lead.findMany.mockResolvedValue([{ id: "lead-1" }]);
        db.campaign.create.mockImplementation(({ data }) => ({ op: "create", ...data }));
        db.lead.updateMany.mockReturnValue({ op: "attach" });
        db.$executeRaw.mockReturnValue({ op: "fit" });
        db.$transaction.mockImplementation(async (ops: unknown[]) => ops);
    });

    it("creates the campaign, attaches the leads and writes their fit in one transaction", async () => {
        const res = await post(["lead-1"]);
        expect(res.status).toBe(201);
        const ops = db.$transaction.mock.calls[0]![0] as { op: string }[];
        expect(ops.map((o) => o.op)).toEqual(["create", "attach", "fit"]);
        const created = await res.json();
        expect(created.id).toBeTruthy();
        expect(db.lead.updateMany.mock.calls[0]![0].data.campaignId).toBe(created.id);
    });

    it("fails as a whole when a write in the transaction fails", async () => {
        db.$transaction.mockRejectedValue(new Error("write failed"));
        expect((await post(["lead-1"])).status).toBe(500);
    });

    it("scores a lead once more when its write was turned down", async () => {
        db.$transaction.mockImplementationOnce(async (ops: unknown[]) => [ops[0], { count: 1 }, 0]);
        expect((await post(["lead-1"])).status).toBe(201);
        expect(db.$transaction).toHaveBeenCalledTimes(2);
    });

    it("still creates a campaign with no leads", async () => {
        expect((await post()).status).toBe(201);
        expect((db.$transaction.mock.calls[0]![0] as unknown[]).length).toBe(1);
    });
});
