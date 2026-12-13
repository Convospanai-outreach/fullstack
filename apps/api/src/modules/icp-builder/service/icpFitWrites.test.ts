import { beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({
    iCP: { findFirst: vi.fn() },
    lead: { findMany: vi.fn() },
    $executeRaw: vi.fn((strings: string[], ...values: unknown[]) => Promise.resolve({ sql: strings.join("?"), values })),
    $queryRaw: vi.fn(),
    $transaction: vi.fn((ops: any) => (typeof ops === "function" ? ops(db) : Promise.all(ops))),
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
        expect(call[1]).not.toContain("hunter"); // the value jsonb_set writes; the WHERE clause does compare it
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

describe("re-scoring while the data changes", () => {
    const icp = { id: "icp-1", criteria: { jobTitles: ["CFO"] }, updatedAt: new Date(1) };
    const rows = Array.from({ length: 201 }, (_, i) => ({ id: `l${String(i).padStart(3, "0")}`, jobTitle: "CFO" }));

    /** Pages like Prisma: a cursor row that no longer exists yields nothing. */
    function table(live: () => typeof rows) {
        db.lead.findMany.mockImplementation(async (args: any) => {
            const all = live();
            let from = 0;
            if (args.cursor) {
                const at = all.findIndex((r) => r.id === args.cursor.id);
                if (at < 0) return [];
                from = at + (args.skip ?? 0);
            }
            const { gt, in: ids } = args.where.id ?? {};
            return all.slice(from).filter((r) => (!gt || r.id > gt) && (!ids || ids.includes(r.id))).slice(0, args.take);
        });
    }

    beforeEach(() => db.iCP.findFirst.mockResolvedValue(icp));

    it("carries on when the ICP is only renamed between pages", async () => {
        table(() => rows);
        db.iCP.findFirst.mockResolvedValueOnce(icp).mockResolvedValue({ ...icp, updatedAt: new Date(2) });
        expect(await rescoreIcpLeads("team-a", "icp-1")).toBe(201);
    });

    it("stops when the criteria are edited between pages", async () => {
        table(() => rows);
        db.iCP.findFirst.mockResolvedValueOnce(icp).mockResolvedValue({ ...icp, criteria: { jobTitles: ["CTO"] } });
        expect(await rescoreIcpLeads("team-a", "icp-1")).toBe(200);
    });

    it("carries on when the last lead of a page is deleted", async () => {
        let live = rows;
        table(() => live);
        db.$transaction.mockImplementationOnce(async (ops: Promise<unknown>[]) => {
            live = rows.filter((r) => r.id !== "l199");
            return Promise.all(ops);
        });
        expect(await rescoreIcpLeads("team-a", "icp-1")).toBe(201);
    });

    it("reads a lead again, once, when its write is turned down", async () => {
        table(() => rows.slice(0, 2));
        db.$transaction.mockResolvedValueOnce([1, 0] as never);
        db.$executeRaw.mockResolvedValue(0 as never);
        expect(await rescoreIcpLeads("team-a", "icp-1")).toBe(1); // the refused write is not counted
        expect(db.lead.findMany).toHaveBeenCalledTimes(2);
        expect(db.lead.findMany.mock.calls[1]![0].where.id).toEqual({ in: ["l001"] });
    });

    it("scores a turned-down lead with its row locked, so a later change cannot refuse it again", async () => {
        table(() => rows.slice(0, 2));
        db.$transaction.mockResolvedValueOnce([1, 0] as never);
        db.$executeRaw.mockResolvedValue(1 as never);
        expect(await rescoreIcpLeads("team-a", "icp-1")).toBe(2);
        expect(sqlOf(db.$queryRaw.mock.calls[0]!)).toContain("FOR UPDATE");
        expect(db.$queryRaw.mock.calls[0]).toContainEqual(["l001"]);
        expect(db.$queryRaw.mock.invocationCallOrder[0]!).toBeLessThan(db.lead.findMany.mock.invocationCallOrder[1]!);
    });

    it("writes only while the scored lead fields are still what was read", () => {
        saveIcpFit(db as never, "icp-1", icp.criteria, { id: "l1", jobTitle: "CFO", location: "Pune", domain: "acme.test" });
        const call = db.$executeRaw.mock.calls[0]!;
        const where = sqlOf(call).split("WHERE \"id\"")[1]!;
        for (const column of ["jobTitle", "location", "domain", "enrichedData"]) expect(where).toContain(`"${column}"`);
        expect(call).toEqual(expect.arrayContaining(["Pune", "acme.test"]));
    });
});
