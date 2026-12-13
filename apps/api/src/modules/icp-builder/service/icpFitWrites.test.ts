import { beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({
    iCP: { findFirst: vi.fn() },
    lead: { findMany: vi.fn() },
    $executeRaw: vi.fn((strings: string[], ...values: unknown[]) => Promise.resolve({ sql: strings.join("?"), values })),
    $transaction: vi.fn((ops: Promise<unknown>[]) => Promise.all(ops)),
}));
vi.mock("@/lib/db", () => ({ prisma: db }));

import { clearOrphanedFit, refitMovedLeads, rescoreIcpLeads, saveIcpFit } from "./icpFit";

const sqlOf = (call: unknown[]) => (call[0] as string[]).join("?");

beforeEach(() => vi.clearAllMocks());

describe("fit writes", () => {
    it("writes only icpFit and the score, merging in the database so other enrichment is kept", () => {
        saveIcpFit(db as never, "icp-1", { jobTitles: ["CFO"] }, { id: "l1", jobTitle: "CFO", enrichedData: { hunter: 1 } });
        const call = db.$executeRaw.mock.calls[0]!;
        expect(sqlOf(call)).toMatch(/jsonb_set\(/);
        expect(sqlOf(call)).toContain("'{icpFit}'");
        expect(call).toContain(100);
        expect(JSON.parse(call.find((v) => typeof v === "string" && v.startsWith("{")) as string)).toMatchObject({ icpId: "icp-1", fit: 100 });
        expect(call).not.toContain(JSON.stringify({ hunter: 1 }));
    });

    it("writes only while the lead is still under that ICP and the criteria are unchanged", () => {
        saveIcpFit(db as never, "icp-1", { jobTitles: ["CFO"] }, { id: "l1", jobTitle: "CFO" });
        const call = db.$executeRaw.mock.calls[0]!;
        expect(sqlOf(call)).toMatch(/"campaignId" IN \(SELECT "id" FROM "Campaign" WHERE "icpId" = \?\)/);
        expect(sqlOf(call)).toMatch(/EXISTS \(SELECT 1 FROM "ICP" WHERE "id" = \? AND "criteria"::jsonb = \?::jsonb FOR SHARE\)/);
        expect(call.slice(-3)).toEqual(["icp-1", "icp-1", JSON.stringify({ jobTitles: ["CFO"] })]);
    });

    it("clears the fit of leads moved to a campaign without an ICP", async () => {
        await refitMovedLeads("team-a", null, ["l1", "l2"]);
        const call = db.$executeRaw.mock.calls[0]!;
        expect(sqlOf(call)).toContain("- 'icpFit'");
        expect(call).toContainEqual(["l1", "l2"]);
    });

    it("stops re-scoring when the ICP is edited meanwhile; the newer edit's run takes over", async () => {
        const first = new Date("2026-12-10T00:00:00Z");
        db.iCP.findFirst
            .mockResolvedValueOnce({ id: "icp-1", criteria: { jobTitles: ["CFO"] }, updatedAt: first })
            .mockResolvedValueOnce({ updatedAt: new Date("2026-12-10T00:01:00Z") });
        db.lead.findMany.mockResolvedValueOnce(Array.from({ length: 200 }, (_, i) => ({ id: `l${String(i).padStart(3, "0")}`, jobTitle: "CFO" })));
        expect(await rescoreIcpLeads("team-a", "icp-1")).toBe(200);
        expect(db.lead.findMany).toHaveBeenCalledTimes(1);
    });

    it("does not fail a finished delete when clearing the leftover scores fails", async () => {
        db.$executeRaw.mockImplementationOnce(() => Promise.reject(new Error("db down")));
        await expect(clearOrphanedFit(db as never, "team-a")).resolves.toBeUndefined();
    });
});
