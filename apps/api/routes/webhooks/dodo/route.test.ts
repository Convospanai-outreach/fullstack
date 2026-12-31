import { beforeEach, describe, expect, it, vi } from "vitest";

const { mockPrisma, mockTx, mockDodo, mockAddCredits, mockPublish, mockAudit } = vi.hoisted(() => {
    const mockTx = {
        $queryRaw: vi.fn(),
        subscription: { update: vi.fn() },
        invoice: { create: vi.fn() },
    };
    return {
        mockTx,
        mockPrisma: {
            creditTransaction: { findFirst: vi.fn() },
            invoice: { findFirst: vi.fn(), updateMany: vi.fn() },
            $executeRaw: vi.fn(),
            subscription: { findFirst: vi.fn(), update: vi.fn() },
            plan: { findUnique: vi.fn() },
            $transaction: vi.fn(),
        },
        mockDodo: {
            webhooks: { unwrap: vi.fn() },
            subscriptions: { retrieve: vi.fn() },
            payments: { retrieve: vi.fn() },
        },
        mockAddCredits: vi.fn(),
        mockPublish: vi.fn(),
        mockAudit: vi.fn(),
    };
});

vi.mock("@/lib/db", () => ({ prisma: mockPrisma }));
vi.mock("@/lib/credits", () => ({ addCredits: mockAddCredits }));
vi.mock("@/lib/outboxService", () => ({ OutboxService: { publishEvent: mockPublish } }));
vi.mock("@/modules/audit/auditService", () => ({ AuditService: { log: mockAudit } }));
vi.mock("@/lib/dodo", () => ({
    dodo: mockDodo,
    planNameForDodoProduct: (id: string) => ({ pdt_growth: "GROWTH" } as Record<string, string>)[id] ?? null,
}));

const DAY = 24 * 60 * 60 * 1000;
const GROWTH = { id: "plan-growth", name: "GROWTH", creditsPerMonth: 2500 };

function delivery(event: unknown, headers: Record<string, string> = { "webhook-id": "msg_1", "webhook-signature": "v1,sig", "webhook-timestamp": "1" }) {
    mockDodo.webhooks.unwrap.mockReturnValue(event);
    return new Request("http://localhost/webhooks/dodo", { method: "POST", headers, body: JSON.stringify(event) });
}

const payment = (over: Record<string, unknown> = {}) => ({
    type: "payment.succeeded",
    data: {
        payment_id: "pay_1",
        subscription_id: "sub_dodo",
        charge_type: "new",
        total_amount: 21384,
        tax: 1584,
        currency: "USD",
        billing: { country: "US" },
        metadata: {},
        ...over,
    },
});

describe("/webhooks/dodo", () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mockPrisma.creditTransaction.findFirst.mockResolvedValue(null);
        mockPrisma.invoice.findFirst.mockResolvedValue(null);
        mockPrisma.subscription.findFirst.mockResolvedValue(null);
        mockPrisma.plan.findUnique.mockResolvedValue(GROWTH);
        mockPrisma.$transaction.mockImplementation((cb: any) => cb(mockTx));
        mockTx.$queryRaw.mockResolvedValue([{ id: "sub-row" }]);
        mockTx.invoice.create.mockResolvedValue({});
        mockAddCredits.mockResolvedValue({ granted: true });
        mockDodo.subscriptions.retrieve.mockResolvedValue({
            product_id: "pdt_growth",
            quantity: 2,
            next_billing_date: new Date(Date.now() + 30 * DAY).toISOString(),
            metadata: { teamId: "team-1", userId: "user-1", planId: "plan-growth" },
        });
    });

    it("rejects a delivery without signature headers", async () => {
        const { POST } = await import("./route");
        const response = await POST(delivery(payment(), {}) as any);
        expect(response.status).toBe(400);
        expect(mockPrisma.$transaction).not.toHaveBeenCalled();
    });

    it("rejects a delivery whose signature does not verify", async () => {
        const { POST } = await import("./route");
        const request = delivery(payment());
        mockDodo.webhooks.unwrap.mockImplementation(() => { throw new Error("bad signature"); });
        const response = await POST(request as any);
        expect(response.status).toBe(401);
        expect(mockPrisma.$transaction).not.toHaveBeenCalled();
    });

    it("on a new subscription grants a month's credits per seat, records the subscription, and invoices the pre-tax value", async () => {
        const { POST } = await import("./route");
        const response = await POST(delivery(payment()) as any);

        expect(response.status).toBe(200);
        expect(mockAddCredits).toHaveBeenCalledWith("team-1", 5000, expect.stringContaining("2 seats"),
            { paymentId: "pay_1", orderId: "sub_dodo" }, "subscription", mockTx);
        const sql = mockTx.$queryRaw.mock.calls[0][0].join("");
        expect(sql).toContain('INSERT INTO "Subscription"');
        expect(sql).toContain("'DODO'");
        expect(mockTx.$queryRaw.mock.calls[0]).toContain(2);
        expect(mockTx.invoice.create).toHaveBeenCalledWith({ data: expect.objectContaining({
            invoiceNumber: "INV-pay_1",
            gateway: "DODO",
            type: "subscription",
            amount: 21384,
            taxAmount: 1584,
            taxableValue: 19800,
            subscriptionId: "sub-row",
        }) });
    });

    it("on a renewal grants the next month's credits the same way", async () => {
        const { POST } = await import("./route");
        await POST(delivery(payment({ charge_type: "renewal", payment_id: "pay_2" })) as any);
        expect(mockAddCredits).toHaveBeenCalledWith("team-1", 5000, expect.any(String), expect.objectContaining({ paymentId: "pay_2" }), "subscription", mockTx);
    });

    it("on a seat change grants only the added seats' share of the rest of the month", async () => {
        mockDodo.subscriptions.retrieve.mockResolvedValue({
            product_id: "pdt_growth", quantity: 4, next_billing_date: new Date(Date.now() + 15 * DAY).toISOString(), metadata: {},
        });
        mockPrisma.subscription.findFirst.mockResolvedValue({ id: "sub-row", userId: "user-1", teamId: "team-1" });
        mockTx.$queryRaw.mockResolvedValue([{ id: "sub-row", seats: 2, currentPeriodEnd: new Date(Date.now() + 15 * DAY) }]);
        const { POST } = await import("./route");

        const response = await POST(delivery(payment({ charge_type: "plan_change", payment_id: "pay_3", total_amount: 9900, tax: 0 })) as any);

        expect(response.status).toBe(200);
        expect(mockTx.subscription.update).toHaveBeenCalledWith({ where: { id: "sub-row" }, data: { planId: "plan-growth", seats: 4 } });
        const credits = mockAddCredits.mock.calls[0][1];
        // Two added seats x 2500 x about half a month, rounded down.
        expect(credits).toBeGreaterThanOrEqual(2499);
        expect(credits).toBeLessThanOrEqual(2500);
        expect(mockTx.invoice.create).toHaveBeenCalledWith({ data: expect.objectContaining({ type: "seats", taxableValue: 9900 }) });
    });

    it("applies a payment once: a repeat delivery does nothing", async () => {
        mockPrisma.invoice.findFirst.mockResolvedValue({ id: "inv-1" });
        const { POST } = await import("./route");
        const response = await POST(delivery(payment()) as any);
        expect(response.status).toBe(200);
        expect(mockPrisma.$transaction).not.toHaveBeenCalled();
    });

    it("treats a unique clash from a concurrent delivery as already applied", async () => {
        mockPrisma.$transaction.mockRejectedValue(Object.assign(new Error("dup"), { code: "P2002" }));
        const { POST } = await import("./route");
        const response = await POST(delivery(payment()) as any);
        expect(response.status).toBe(200);
    });

    it("records a payment it cannot attribute to a team or plan for manual follow-up", async () => {
        mockDodo.subscriptions.retrieve.mockResolvedValue({ product_id: "pdt_unknown", quantity: 1, next_billing_date: new Date().toISOString(), metadata: {} });
        const { POST } = await import("./route");
        const response = await POST(delivery(payment()) as any);
        expect(response.status).toBe(200);
        expect(mockAudit).toHaveBeenCalledWith("unknown", null, "WEBHOOK_UNRECOGNIZED_PLAN", "Billing", "pay_1", expect.any(Object), null, null, true);
        expect(mockPrisma.$transaction).not.toHaveBeenCalled();
    });

    it("ends access at once when the subscription expires", async () => {
        mockPrisma.subscription.findFirst.mockResolvedValue({ id: "sub-row", seats: 2 });
        const { POST } = await import("./route");
        await POST(delivery({ type: "subscription.expired", data: { subscription_id: "sub_dodo", quantity: 2 } }) as any);
        expect(mockPrisma.subscription.update).toHaveBeenCalledWith({ where: { id: "sub-row" }, data: { status: "canceled" } });
    });

    it("keeps the paid time when a subscription is set to cancel at the end of the period", async () => {
        mockPrisma.subscription.findFirst.mockResolvedValue({ id: "sub-row", seats: 2 });
        const { POST } = await import("./route");
        await POST(delivery({ type: "subscription.cancelled", data: { subscription_id: "sub_dodo", status: "active", cancel_at_next_billing_date: true, quantity: 2 } }) as any);
        expect(mockPrisma.subscription.update).not.toHaveBeenCalled();
    });

    it("lowers the seats when they were reduced in Dodo", async () => {
        mockPrisma.subscription.findFirst.mockResolvedValue({ id: "sub-row", seats: 4 });
        const { POST } = await import("./route");
        await POST(delivery({ type: "subscription.updated", data: { subscription_id: "sub_dodo", quantity: 2 } }) as any);
        expect(mockPrisma.subscription.update).toHaveBeenCalledWith({ where: { id: "sub-row" }, data: { seats: 2 } });
    });

    const refunded = { type: "refund.succeeded", data: { payment_id: "pay_1", refund_id: "ref_2", amount: 1000 } };
    // $executeRaw is a tagged template: the values after the SQL strings are what gets written.
    const post = async (request: Request) => (await import("./route")).POST(request as any);
    const writtenValues = () => mockPrisma.$executeRaw.mock.calls[0]!.slice(1);

    it("records the total of the payment's succeeded refunds, not only the newest one", async () => {
        mockDodo.payments.retrieve.mockResolvedValue({
            refunds: [
                { amount: 3000, status: "succeeded", is_partial: true },
                { amount: 1000, status: "succeeded", is_partial: true },
                { amount: 9000, status: "failed", is_partial: true },
            ],
        });
        expect((await post(delivery(refunded))).status).toBe(200);
        expect(mockDodo.payments.retrieve).toHaveBeenCalledWith("pay_1", { timeout: 10_000, maxRetries: 1 });
        expect(writtenValues()).toContain(4000);
        expect(writtenValues()).toContain("DODO");
    });

    it("counts a full refund that states no amount as the whole invoice", async () => {
        mockDodo.payments.retrieve.mockResolvedValue({ refunds: [{ amount: null, status: "succeeded", is_partial: false }] });
        await post(delivery(refunded));
        expect(writtenValues()).toContain(2_147_483_647);
    });

    it("answers 500 when Dodo can't be read, so the refund is sent again", async () => {
        mockDodo.payments.retrieve.mockRejectedValue(new Error("down"));
        vi.spyOn(console, "error").mockImplementation(() => {});
        expect((await post(delivery(refunded))).status).toBe(500);
        expect(mockPrisma.$executeRaw).not.toHaveBeenCalled();
    });

    it("records an opened dispute on the invoice", async () => {
        mockPrisma.invoice.updateMany.mockResolvedValue({ count: 1 });
        expect((await post(delivery({ type: "dispute.opened", data: { payment_id: "pay_1", dispute_id: "dp_1" } }))).status).toBe(200);
        expect(mockPrisma.invoice.updateMany).toHaveBeenCalledWith({
            where: { gateway: "DODO", paymentId: "pay_1", disputedAt: null },
            data: { disputedAt: expect.any(Date) },
        });
    });
});
