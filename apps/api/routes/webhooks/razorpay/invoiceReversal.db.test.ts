/**
 * Refunds and disputes of our own billing, sent as signed events through the webhook into a real Postgres: they must
 * reach the invoice, which is what partner commission is worked out from (AFF-02).
 * Same guard as refund.db.test.ts: it writes rows, so it runs only against a throwaway loopback database.
 */
import { createHmac, randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/razorpay", () => ({ razorpay: { orders: { fetch: vi.fn() } }, isRazorpayConfigured: true }));

const DISPOSABLE = ["/craftmyfunnel_api_ci", "/cmf_mcp_review"];
const target = (() => { try { return new URL(process.env["DATABASE_URL"] ?? ""); } catch { return null; } })();
const disposable = !!target && ["localhost", "127.0.0.1"].includes(target.hostname) && DISPOSABLE.includes(target.pathname);

const SECRET = "refund_test_secret";
const AMOUNT = 500_000;

describe.skipIf(!disposable)("Razorpay refunds and disputes of our invoices", () => {
    let prisma: typeof import("@/lib/db")["prisma"];
    let POST: typeof import("./route")["POST"];
    const teamId = `reversal-db-${randomUUID()}`;
    const userId = `user-${teamId}`;
    let paymentId: string;

    const send = (event: string, payload: unknown) => {
        const body = JSON.stringify({ event, payload });
        const signature = createHmac("sha256", SECRET).update(body).digest("hex");
        return POST(new Request("http://localhost/webhooks/razorpay", { method: "POST", headers: { "x-razorpay-signature": signature }, body }));
    };
    const refund = (total: number) => send("refund.processed", {
        payment: { entity: { id: paymentId, order_id: null, amount_refunded: total, captured: true } },
    });
    const dispute = () => send("payment.dispute.created", { dispute: { entity: { id: "disp_test", payment_id: paymentId } } });
    const invoice = () => prisma.invoice.findFirstOrThrow({ where: { teamId, paymentId } });

    beforeAll(async () => {
        process.env["RAZORPAY_WEBHOOK_SECRET"] = SECRET;
        ({ prisma } = await import("@/lib/db"));
        ({ POST } = await import("./route"));
        await prisma.team.create({ data: { id: teamId, name: "Reversal test" } });
        await prisma.user.create({ data: { id: userId, email: `${userId}@example.com` } });
    }, 60_000);

    beforeEach(async () => {
        paymentId = `pay_${randomUUID()}`;
        await prisma.invoice.create({
            data: { invoiceNumber: `INV-${paymentId}`, teamId, userId, type: "subscription", description: "Plan", amount: AMOUNT, currency: "INR", paymentId, status: "paid" },
        });
    });

    afterAll(async () => {
        if (!prisma) return;
        await prisma.invoice.deleteMany({ where: { teamId } });
        await prisma.user.deleteMany({ where: { id: userId } });
        await prisma.team.deleteMany({ where: { id: teamId } });
    }, 60_000);

    it("saves the running refund total, keeps a part refund paid and marks a full one refunded", async () => {
        expect((await refund(190_000)).status).toBe(200);
        expect(await invoice()).toMatchObject({ refundedAmount: 190_000, status: "paid", refundedAt: expect.any(Date) });
        await refund(AMOUNT);
        expect(await invoice()).toMatchObject({ refundedAmount: AMOUNT, status: "refunded" });
    });

    it("never lowers the total or moves its date for a repeat or a late event", async () => {
        await refund(190_000);
        const first = await invoice();
        await refund(190_000);
        await refund(50_000);
        expect(await invoice()).toEqual(first);
    });

    it("records a dispute once", async () => {
        expect((await dispute()).status).toBe(200);
        const first = await invoice();
        expect(first.disputedAt).toEqual(expect.any(Date));
        await dispute();
        expect(await invoice()).toEqual(first);
    });
});
