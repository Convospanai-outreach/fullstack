import { beforeEach, describe, expect, it, vi } from "vitest";
import type { NextRequest } from "next/server";

const { mocks } = vi.hoisted(() => ({
    mocks: {
        getSuperAdminActor: vi.fn(),
        auditSuperAdmin: vi.fn(),
        prisma: {
            partner: { findMany: vi.fn(), findUnique: vi.fn(), create: vi.fn(), update: vi.fn() },
            partnerLink: { create: vi.fn(), updateMany: vi.fn() },
            featureFlag: { findUnique: vi.fn() },
            teamReferral: { findMany: vi.fn() },
            invoice: { findMany: vi.fn(), findUnique: vi.fn(), update: vi.fn(), updateMany: vi.fn() },
            partnerCommission: { findMany: vi.fn(), create: vi.fn(), updateMany: vi.fn() },
            partnerPayout: { create: vi.fn() },
            $transaction: vi.fn(),
        },
    },
}));
vi.mock("@/lib/superadmin/actor", () => ({ getSuperAdminActor: mocks.getSuperAdminActor, auditSuperAdmin: mocks.auditSuperAdmin }));
vi.mock("@/lib/db", () => ({ prisma: mocks.prisma }));

import { GET, POST } from "./route";

const post = (body: unknown) =>
    POST(new Request("https://app.example.com/api/superadmin/partners", { method: "POST", body: JSON.stringify(body) }) as unknown as NextRequest);
const listRequest = () => new Request("https://app.example.com/api/superadmin/partners") as unknown as NextRequest;

beforeEach(() => {
    vi.clearAllMocks();
    mocks.getSuperAdminActor.mockResolvedValue({ id: "admin-1", email: "admin@example.com" });
    mocks.auditSuperAdmin.mockResolvedValue(undefined);
    mocks.prisma.teamReferral.findMany.mockResolvedValue([]);
    mocks.prisma.partner.findUnique.mockResolvedValue({ status: "approved" });
    mocks.prisma.invoice.updateMany.mockResolvedValue({ count: 1 });
    mocks.prisma.partnerCommission.findMany.mockResolvedValue([]);
    mocks.prisma.$transaction.mockImplementation((fn: (tx: unknown) => unknown) => fn(mocks.prisma));
});

describe("superadmin partners", () => {
    it("needs a superadmin", async () => {
        mocks.getSuperAdminActor.mockResolvedValue(null);
        expect((await GET(listRequest())).status).toBe(401);
        expect((await post({ action: "addPartner", name: "A", email: "a@b.co" })).status).toBe(401);
        expect(mocks.prisma.partner.create).not.toHaveBeenCalled();
    });

    it("lists partners with clicks and new workspaces per link", async () => {
        mocks.prisma.featureFlag.findUnique.mockResolvedValue({ isEnabled: true });
        mocks.prisma.partner.findMany.mockResolvedValue([
            { id: "p1", name: "A", email: "a@b.co", status: "approved", createdAt: "x", links: [{ id: "l1", code: "c", label: null, status: "active", createdAt: "x", _count: { clicks: 5, referrals: 2 } }] },
        ]);
        const body = await (await GET(listRequest())).json();
        expect(body.enabled).toBe(true);
        expect(body.partners[0].links[0]).toMatchObject({ clicks: 5, signups: 2 });
        expect(body.partners[0].links[0]._count).toBeUndefined();
    });

    it("adds a partner with a lower-case email and records who did it", async () => {
        const res = await post({ action: "addPartner", name: " Agency ", email: "Owner@Agency.com" });
        expect(res.status).toBe(200);
        expect(mocks.prisma.partner.create).toHaveBeenCalledWith({ data: { name: "Agency", email: "owner@agency.com", createdBy: "admin-1" } });
        expect(mocks.auditSuperAdmin).toHaveBeenCalledWith(expect.anything(), "PARTNER_ADDPARTNER", expect.anything(), expect.anything());
    });

    it("issues links with an unguessable code", async () => {
        await post({ action: "addLink", partnerId: "p1" });
        const code = mocks.prisma.partnerLink.create.mock.calls[0][0].data.code as string;
        expect(code).toMatch(/^[a-f0-9]{16}$/);
    });

    it("revokes only an active link", async () => {
        await post({ action: "revokeLink", linkId: "l1" });
        expect(mocks.prisma.partnerLink.updateMany).toHaveBeenCalledWith({
            where: { id: "l1", status: "active" },
            data: { status: "revoked", revokedAt: expect.any(Date) },
        });
    });

    it.each([
        [{ action: "addPartner", name: "A", email: "not-an-email" }],
        [{ action: "setPartnerStatus", partnerId: "p1", status: "deleted" }],
        [{ action: "dropTables" }],
    ])("rejects bad input %j", async (body) => {
        expect((await post(body)).status).toBe(400);
        expect(mocks.auditSuperAdmin).not.toHaveBeenCalled();
    });

    it("changes nothing when the audit record cannot be written", async () => {
        mocks.auditSuperAdmin.mockRejectedValue(new Error("db down"));
        expect((await post({ action: "addLink", partnerId: "p1" })).status).toBe(500);
        expect(mocks.prisma.partnerLink.create).not.toHaveBeenCalled();
    });

    it("shows each partner's balance per currency, even if the ledger sync fails", async () => {
        mocks.prisma.featureFlag.findUnique.mockResolvedValue({ isEnabled: true });
        mocks.prisma.partner.findMany.mockResolvedValue([{ id: "p1", name: "A", email: "a@b.co", status: "approved", createdAt: "x", links: [] }]);
        mocks.prisma.teamReferral.findMany.mockRejectedValue(new Error("db blip"));
        mocks.prisma.partnerCommission.findMany.mockResolvedValue([
            { partnerId: "p1", currency: "USD", amount: 3168, status: "PENDING", payableAt: new Date("2000-01-01") },
            { partnerId: "p2", currency: "USD", amount: 100, status: "PENDING", payableAt: new Date("2000-01-01") },
        ]);
        const res = await GET(listRequest());
        expect(res.status).toBe(200);
        expect((await res.json()).partners[0].balances).toEqual([{ currency: "USD", onHold: 0, payable: 3168, paid: 0 }]);
    });

    it("records a full refund, marks the invoice refunded, and updates the ledger", async () => {
        mocks.prisma.invoice.findUnique.mockResolvedValue({ id: "i1", amount: 9900, refundedAmount: null });
        expect((await post({ action: "recordRefund", invoiceNumber: "INV-pay_1", refundedAmount: 9900 })).status).toBe(200);
        expect(mocks.prisma.invoice.updateMany).toHaveBeenCalledWith({
            where: { id: "i1", OR: [{ refundedAmount: null }, { refundedAmount: { lte: 9900 } }] },
            data: { refundedAmount: 9900, refundedAt: expect.any(Date), status: "refunded" },
        });
        expect(mocks.prisma.teamReferral.findMany).toHaveBeenCalled();
    });

    it("keeps a partly refunded invoice paid", async () => {
        mocks.prisma.invoice.findUnique.mockResolvedValue({ id: "i1", amount: 9900, refundedAmount: null });
        await post({ action: "recordRefund", invoiceNumber: "INV-pay_1", refundedAmount: 4950 });
        expect(mocks.prisma.invoice.updateMany.mock.calls[0][0].data.status).toBeUndefined();
    });

    it("answers 409 when another admin raised the refund total meanwhile", async () => {
        mocks.prisma.invoice.findUnique.mockResolvedValue({ id: "i1", amount: 9900, refundedAmount: null });
        mocks.prisma.invoice.updateMany.mockResolvedValue({ count: 0 });
        expect((await post({ action: "recordRefund", invoiceNumber: "INV-pay_1", refundedAmount: 4950 })).status).toBe(409);
    });

    it("refuses a refund for an unknown invoice or above the invoice amount", async () => {
        mocks.prisma.invoice.findUnique.mockResolvedValueOnce(null);
        expect((await post({ action: "recordRefund", invoiceNumber: "INV-x", refundedAmount: 100 })).status).toBe(404);
        mocks.prisma.invoice.findUnique.mockResolvedValueOnce({ id: "i1", amount: 9900, refundedAmount: null });
        expect((await post({ action: "recordRefund", invoiceNumber: "INV-pay_1", refundedAmount: 9901 })).status).toBe(400);
        expect(mocks.prisma.invoice.updateMany).not.toHaveBeenCalled();
    });

    it("records a dispute once", async () => {
        mocks.prisma.invoice.updateMany.mockResolvedValue({ count: 1 });
        expect((await post({ action: "recordDispute", invoiceNumber: "INV-pay_1" })).status).toBe(200);
        expect(mocks.prisma.invoice.updateMany).toHaveBeenCalledWith({
            where: { invoiceNumber: "INV-pay_1", disputedAt: null },
            data: { disputedAt: expect.any(Date) },
        });
        mocks.prisma.invoice.updateMany.mockResolvedValue({ count: 0 });
        mocks.prisma.invoice.findUnique.mockResolvedValue(null);
        expect((await post({ action: "recordDispute", invoiceNumber: "INV-x" })).status).toBe(404);
    });

    it("records a payout of what is payable, by the signed-in admin", async () => {
        mocks.prisma.partnerCommission.findMany.mockResolvedValue([{ id: "c1", amount: 3168 }]);
        mocks.prisma.partnerPayout.create.mockResolvedValue({ id: "po1" });
        mocks.prisma.partnerCommission.updateMany.mockResolvedValue({ count: 1 });
        const res = await post({ action: "recordPayout", partnerId: "p1", currency: "usd", reference: "UTR 123" });
        expect(await res.json()).toEqual({ success: true, payoutId: "po1", amount: 3168 });
        expect(mocks.prisma.partnerPayout.create.mock.calls[0][0].data).toMatchObject({ partnerId: "p1", currency: "USD", amount: 3168, reference: "UTR 123", createdBy: "admin-1" });
    });

    it("answers 409 when nothing is payable", async () => {
        expect((await post({ action: "recordPayout", partnerId: "p1", currency: "USD" })).status).toBe(409);
        expect(mocks.prisma.partnerPayout.create).not.toHaveBeenCalled();
    });

    it.each([
        [{ action: "recordRefund", invoiceNumber: "INV-1", refundedAmount: 10.5 }],
        [{ action: "recordRefund", invoiceNumber: "INV-1", refundedAmount: "100" }],
        [{ action: "recordRefund", invoiceNumber: "INV-1", refundedAmount: 0 }],
        [{ action: "recordPayout", partnerId: "p1" }],
    ])("rejects bad money input %j", async (body) => {
        expect((await post(body)).status).toBe(400);
    });

    it("answers 409 for a duplicate partner email", async () => {
        mocks.prisma.partner.create.mockRejectedValue(Object.assign(new Error("dup"), { code: "P2002" }));
        expect((await post({ action: "addPartner", name: "A", email: "a@b.co" })).status).toBe(409);
    });
});

describe("suspended partners", () => {
    it("refuses a payout to a suspended partner", async () => {
        mocks.prisma.partner.findUnique.mockResolvedValue({ status: "suspended" });
        mocks.prisma.partnerCommission.findMany.mockResolvedValue([{ id: "c1", amount: 3168 }]);
        expect((await post({ action: "recordPayout", partnerId: "p1", currency: "USD" })).status).toBe(409);
        expect(mocks.prisma.partnerPayout.create).not.toHaveBeenCalled();
    });
});
