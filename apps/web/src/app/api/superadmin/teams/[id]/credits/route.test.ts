import { describe, it, expect, vi, beforeEach } from "vitest";
import type { NextRequest } from "next/server";

const { tx, prismaMock } = vi.hoisted(() => {
    const tx = {
        team: { findUnique: vi.fn(), updateMany: vi.fn(), findUniqueOrThrow: vi.fn() },
        creditTransaction: { create: vi.fn() },
    };
    return { tx, prismaMock: { $transaction: vi.fn(async (fn: (t: typeof tx) => unknown) => fn(tx)) } };
});
vi.mock("@/lib/db", () => ({ prisma: prismaMock }));
vi.mock("@/lib/superadmin/actor", () => ({
    getSuperAdminActor: vi.fn(async () => ({ id: "su1", email: "a@b.test", enterpriseRole: "SUPER_ADMIN" })),
    auditSuperAdmin: vi.fn(async () => undefined),
}));

import { POST } from "./route";

const req = (url: string, body: unknown) => new Request(url, { method: "POST", body: JSON.stringify(body) }) as unknown as NextRequest;


const call = (amount: number) =>
    POST(req("http://x.test/api/superadmin/teams/t1/credits", { amount, reason: "fix" }), { params: Promise.resolve({ id: "t1" }) });

describe("credit adjustment", () => {
    beforeEach(() => {
        vi.clearAllMocks();
        tx.team.findUnique.mockResolvedValue({ credits: 100 });
        tx.team.updateMany.mockResolvedValue({ count: 1 });
        tx.team.findUniqueOrThrow.mockResolvedValue({ credits: 70 });
    });

    it("removes credits with a conditional update so the balance can't go below zero", async () => {
        const res = await call(-30);
        expect(res.status).toBe(200);
        expect(tx.team.updateMany).toHaveBeenCalledWith({ where: { id: "t1", credits: { gte: 30 } }, data: { credits: { increment: -30 } } });
    });

    it("refuses with 409 when another change took the balance below the amount first", async () => {
        tx.team.updateMany.mockResolvedValue({ count: 0 });
        const res = await call(-30);
        expect(res.status).toBe(409);
        expect(tx.creditTransaction.create).not.toHaveBeenCalled();
    });

    it("adds credits without a balance condition", async () => {
        await call(25);
        expect(tx.team.updateMany).toHaveBeenCalledWith({ where: { id: "t1" }, data: { credits: { increment: 25 } } });
    });
});
