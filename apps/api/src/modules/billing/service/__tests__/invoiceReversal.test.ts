import { beforeEach, describe, expect, it, vi } from "vitest";

const { prisma } = vi.hoisted(() => ({ prisma: { $executeRaw: vi.fn(), invoice: { updateMany: vi.fn() } } }));
vi.mock("@/lib/db", () => ({ prisma }));

import { recordInvoiceDispute, recordInvoiceRefund } from "../invoiceReversal";

describe("invoiceReversal", () => {
    beforeEach(() => vi.clearAllMocks());

    it("writes the refund total for that gateway's payment only", async () => {
        await recordInvoiceRefund("RAZORPAY", "pay_1", 500);
        const values = prisma.$executeRaw.mock.calls[0]!.slice(1);
        expect(values).toEqual(expect.arrayContaining([500, "RAZORPAY", "pay_1"]));
    });

    it("marks only an invoice with no dispute yet", async () => {
        await recordInvoiceDispute("DODO", "pay_1");
        expect(prisma.invoice.updateMany).toHaveBeenCalledWith({
            where: { gateway: "DODO", paymentId: "pay_1", disputedAt: null },
            data: { disputedAt: expect.any(Date) },
        });
    });

    it("lets a database failure through, so the webhook answers 500 and the event is sent again", async () => {
        prisma.$executeRaw.mockRejectedValue(new Error("down"));
        prisma.invoice.updateMany.mockRejectedValue(new Error("down"));
        await expect(recordInvoiceRefund("DODO", "pay_1", 1)).rejects.toThrow("down");
        await expect(recordInvoiceDispute("DODO", "pay_1")).rejects.toThrow("down");
    });
});
