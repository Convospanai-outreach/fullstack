/**
 * Refunds against a real Postgres, sent as signed events through the webhook itself: the one conditional write is what
 * keeps a repeat, a late event or two at once from counting twice, and a mocked test can't check it.
 * Same guard as lead-check/leadGate.db.test.ts: it writes rows, so it runs only against a throwaway loopback database.
 */
import { createHmac, randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const { fetchOrder } = vi.hoisted(() => ({ fetchOrder: vi.fn() }));
vi.mock("@/lib/razorpay", () => ({ razorpay: { orders: { fetch: fetchOrder } }, isRazorpayConfigured: true }));

const DISPOSABLE = ["/craftmyfunnel_api_ci", "/cmf_mcp_review"];
const target = (() => { try { return new URL(process.env["DATABASE_URL"] ?? ""); } catch { return null; } })();
const disposable = !!target && ["localhost", "127.0.0.1"].includes(target.hostname) && DISPOSABLE.includes(target.pathname);

const SECRET = "refund_test_secret";
const AMOUNT = 500_000;
// Letters only: the audit log hides long runs of digits as phone numbers, and a random id sometimes has one.
const gatewayId = (kind: string) => `${kind}_${randomUUID().replace(/[\d-]/g, (c) => "ghijklmnop"[Number(c)] ?? "")}`;

describe.skipIf(!disposable)("Razorpay refunds with a real database", () => {
    let prisma: typeof import("@/lib/db")["prisma"];
    let POST: typeof import("./route")["POST"];
    const teamId = `refund-db-${randomUUID()}`;
    let productId: string;
    let paymentId: string;
    let sessionId: string;

    const send = (event: string, payload: unknown) => {
        const body = JSON.stringify({ event, payload });
        const signature = createHmac("sha256", SECRET).update(body).digest("hex");
        return POST(new Request("http://localhost/webhooks/razorpay", { method: "POST", headers: { "x-razorpay-signature": signature }, body }));
    };
    const capture = () => send("payment.captured", { payment: { entity: { id: paymentId, order_id: sessionId, amount: AMOUNT, currency: "INR", notes: [] } } });
    // The refund's own amount is always 1,000 here, so reading it in place of the payment's running total gives a wrong number.
    const refund = (total: number, payment: Record<string, unknown> = {}, event = "refund.processed") => send(event, {
        refund: { entity: { id: gatewayId("rfnd"), amount: 1_000, payment_id: paymentId, status: "processed" } },
        payment: { entity: { id: paymentId, order_id: sessionId, amount: AMOUNT, currency: "INR", amount_refunded: total, refund_status: total < AMOUNT ? "partial" : "full", captured: true, ...payment } },
    });
    const newOrder = (over: Record<string, unknown> = {}) =>
        prisma.order.create({ data: { teamId, productId, gateway: "RAZORPAY", gatewaySessionId: sessionId, amount: AMOUNT, currency: "INR", customerEmail: "buyer@example.com", ...over } });
    const stored = async (id: string) => {
        const { status, refundedAmount } = await prisma.order.findUniqueOrThrow({ where: { id } });
        return [status, refundedAmount];
    };
    const audits = () => prisma.auditLog.findMany({ where: { orgId: teamId }, select: { action: true, entityId: true, metadata: true } });

    beforeAll(async () => {
        process.env["RAZORPAY_WEBHOOK_SECRET"] = SECRET;
        ({ prisma } = await import("@/lib/db"));
        ({ POST } = await import("./route"));
        await prisma.team.create({ data: { id: teamId, name: "Refund test" } });
        productId = (await prisma.product.create({ data: { teamId, name: "Guide", priceAmount: AMOUNT, currency: "INR" } })).id;
    }, 60_000);

    beforeEach(() => {
        fetchOrder.mockReset();
        paymentId = gatewayId("pay");
        sessionId = gatewayId("order");
    });

    afterAll(async () => {
        if (!prisma) return;
        await prisma.outboxEvent.deleteMany({ where: { teamId } });
        await prisma.auditLog.deleteMany({ where: { orgId: teamId } });
        await prisma.order.deleteMany({ where: { teamId } });
        await prisma.product.deleteMany({ where: { teamId } });
        await prisma.team.deleteMany({ where: { id: teamId } });
    }, 60_000);

    it("saves a part refund as the payment's running total and keeps the order paid", async () => {
        const { id } = await newOrder();
        await capture();
        expect((await refund(190_000)).status).toBe(200);
        expect(await stored(id)).toEqual(["CAPTURED", 190_000]);
    });

    it("changes nothing for a repeat or a smaller, late total", async () => {
        const { id } = await newOrder();
        await capture();
        await refund(190_000);
        expect((await refund(190_000)).status).toBe(200);
        expect((await refund(50_000)).status).toBe(200);
        expect(await stored(id)).toEqual(["CAPTURED", 190_000]);
        expect((await audits()).filter((row) => row.entityId === id)).toEqual([]);
    });

    it("marks the order refunded once the total reaches its amount, and never goes back", async () => {
        const { id } = await newOrder();
        await capture();
        await refund(AMOUNT - 1);
        expect(await stored(id)).toEqual(["CAPTURED", AMOUNT - 1]);
        await refund(AMOUNT);
        expect(await stored(id)).toEqual(["REFUNDED", AMOUNT]);
        await refund(190_000);
        expect(await stored(id)).toEqual(["REFUNDED", AMOUNT]);
    });

    it("keeps an order that is already marked refunded that way, whatever total arrives", async () => {
        const { id } = await newOrder({ gatewayPaymentId: paymentId, status: "REFUNDED" });
        await refund(190_000);
        expect(await stored(id)).toEqual(["REFUNDED", 190_000]);
    });

    it("never saves more than the order's amount", async () => {
        const { id } = await newOrder();
        await capture();
        await refund(5_000_000_000);
        expect(await stored(id)).toEqual(["REFUNDED", AMOUNT]);
    });

    it("ends at the largest total when several arrive at once", async () => {
        const { id } = await newOrder();
        await capture();
        const answers = await Promise.all([300_000, 100_000, 450_000, 200_000, 450_000].map((total) => refund(total)));
        expect(answers.map((res) => res.status)).toEqual([200, 200, 200, 200, 200]);
        expect(await stored(id)).toEqual(["CAPTURED", 450_000]);
    });

    it("leaves another gateway's order alone when its ids are the same", async () => {
        const paid = await newOrder({ gateway: "STRIPE", gatewaySessionId: "cs_1", gatewayPaymentId: paymentId, status: "CAPTURED" });
        const unpaid = await newOrder({ gateway: "STRIPE" });
        expect((await refund(190_000)).status).toBe(200);
        expect(await stored(paid.id)).toEqual(["CAPTURED", 0]);
        expect((await audits()).filter((row) => [paid.id, unpaid.id].includes(row.entityId!))).toEqual([]);
    });

    it("touches only the order with that payment", async () => {
        const mine = await newOrder();
        await capture();
        const other = await newOrder({ gatewaySessionId: "order_other", gatewayPaymentId: gatewayId("pay"), status: "CAPTURED" });
        await refund(190_000);
        expect(await stored(mine.id)).toEqual(["CAPTURED", 190_000]);
        expect(await stored(other.id)).toEqual(["CAPTURED", 0]);
    });

    it("publishes nothing, starts no delivery and leaves the time of the last delivery change alone", async () => {
        const { id } = await newOrder();
        await capture();
        const before = await prisma.order.findUniqueOrThrow({ where: { id } });
        expect(await prisma.outboxEvent.count({ where: { aggregateId: id } })).toBe(1);
        await refund(190_000);
        await refund(AMOUNT);
        expect(await prisma.outboxEvent.count({ where: { aggregateId: id } })).toBe(1);
        expect(await prisma.order.findUniqueOrThrow({ where: { id } })).toEqual({ ...before, status: "REFUNDED", refundedAmount: AMOUNT });
        expect(await prisma.lead.count({ where: { teamId } })).toBe(0);
    });

    it.each([190_000, AMOUNT])("is not undone by the payment event coming again after a refund of %i", async (total) => {
        const { id } = await newOrder();
        await capture();
        await refund(total);
        expect((await capture()).status).toBe(200);
        expect(await stored(id)).toEqual([total === AMOUNT ? "REFUNDED" : "CAPTURED", total]);
        expect(await prisma.outboxEvent.count({ where: { aggregateId: id } })).toBe(1);
        expect((await audits()).filter((row) => row.entityId === id)).toEqual([]);
    });

    it("accepts a refund of a payment it does not know, such as our own billing, without asking Razorpay", async () => {
        const { id } = await newOrder({ gatewaySessionId: "order_known", gatewayPaymentId: gatewayId("pay"), status: "CAPTURED" });
        expect((await refund(190_000)).status).toBe(200);
        expect((await refund(190_000, { order_id: null })).status).toBe(200);
        expect(await stored(id)).toEqual(["CAPTURED", 0]);
        expect((await audits()).filter((row) => row.entityId === id)).toEqual([]);
        expect(fetchOrder).not.toHaveBeenCalled();
    });

    it("records a refund for our order that was never marked paid with that payment, and changes nothing else", async () => {
        const { id } = await newOrder();
        expect((await refund(AMOUNT)).status).toBe(200);
        expect(await stored(id)).toEqual(["PENDING", 0]);
        expect((await audits()).filter((row) => row.entityId === id)).toEqual([
            { action: "WEBHOOK_REFUND_NOT_APPLIED", entityId: id, metadata: { paymentId, amountRefunded: AMOUNT } },
        ]);
        // Known limit: if the payment event comes only now, the order counts as paid in full. The entry above is the trace.
        await capture();
        expect(await stored(id)).toEqual(["CAPTURED", 0]);
    });

    it("records a refund of a second payment for an order that another payment paid for", async () => {
        const { id } = await newOrder();
        await capture();
        const first = paymentId;
        paymentId = gatewayId("pay");
        await refund(AMOUNT);
        expect(await stored(id)).toEqual(["CAPTURED", 0]);
        expect((await audits()).filter((row) => row.entityId === id).map((row) => row.metadata)).toEqual([{ paymentId, amountRefunded: AMOUNT }]);
        expect(first).not.toBe(paymentId);
    });

    it("ignores a payment that was never captured, and every other refund event", async () => {
        const { id } = await newOrder();
        await capture();
        expect((await refund(190_000, { captured: false })).status).toBe(200);
        for (const event of ["refund.created", "refund.failed", "refund.speed_changed"]) expect((await refund(190_000, {}, event)).status).toBe(200);
        expect(await stored(id)).toEqual(["CAPTURED", 0]);
    });
});
