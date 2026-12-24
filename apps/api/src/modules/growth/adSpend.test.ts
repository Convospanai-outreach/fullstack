import { beforeEach, describe, expect, it, vi } from "vitest";

// The test database runs one transaction at a time, so only this shows locally that a save waits its turn before it reads.
const { calls, saved, tx } = vi.hoisted(() => {
    const calls: string[] = [];
    const saved: unknown[] = [];
    const log = (name: string, result: unknown) => vi.fn(async (..._args: unknown[]) => { calls.push(name); return result; });
    return {
        calls, saved,
        tx: {
            $executeRaw: vi.fn(async (sql: TemplateStringsArray, ...values: unknown[]) => { calls.push(`${sql.join("?").replace(/\s+/g, " ").trim().slice(0, 42)} ${values[0]}`); return 1; }),
            adSpend: {
                findMany: log("read", saved), findFirst: log("read one", null), createMany: log("create", { count: 1 }),
                updateMany: log("update", { count: 1 }), deleteMany: log("delete", { count: 1 }),
            },
        },
    };
});
const transaction = vi.hoisted(() => vi.fn());
vi.mock("@/lib/db", () => ({ prisma: { $transaction: transaction, adSpend: tx.adSpend } }));

import { deleteSpend, editSpend, previewSpend, saveSpend } from "./adSpend";

const LOCK = "SELECT pg_advisory_xact_lock(7404, hashtex team-1";
const input = { channel: "meta_ads", campaignName: "Diwali", startDate: "2026-12-01", endDate: "2026-12-31", amount: "5", currency: "INR" };
const rows = [{ row: 2, spend: { channel: "meta_ads" as const, campaignName: "Diwali", startDate: "2026-12-01", endDate: "2026-12-31", amount: 500, currency: "INR" } }];

describe("saving ad spend", () => {
    beforeEach(() => {
        calls.length = 0;
        saved.length = 0;
        transaction.mockReset().mockImplementation(async (work: (client: typeof tx) => unknown) => work(tx));
    });

    it("takes the team's turn before it reads what is saved", async () => {
        await saveSpend("team-1", "user-1", rows, { entry: "CSV", approves: () => true });
        expect(calls).toEqual([LOCK, "read", "create"]);
        calls.length = 0;
        await expect(editSpend("team-1", "spend-1", input)).rejects.toMatchObject({ statusCode: 404 });
        expect(calls).toEqual([LOCK, "read one"]);
    });

    it("takes the team's turn to delete, so a save can't be told it changed an entry that is gone", async () => {
        await deleteSpend("team-1", "spend-1");
        expect(calls).toEqual([LOCK, "delete"]);
    });

    it("writes nothing in a preview", async () => {
        const plan = await previewSpend("team-1", rows);
        expect(plan.lines[0]!.outcome).toBe("add");
        expect(transaction).not.toHaveBeenCalled();
        expect(calls).toEqual(["read"]);
    });

    it("does not touch the database for a file with nothing to save", async () => {
        const plan = await saveSpend("team-1", "user-1", [{ row: 2, reason: "There is no amount." }], { entry: "CSV", approves: () => true });
        expect(plan).toEqual({ lines: [], refused: [{ row: 2, reason: "There is no amount." }], saved: true });
        expect(transaction).not.toHaveBeenCalled();
    });
});
