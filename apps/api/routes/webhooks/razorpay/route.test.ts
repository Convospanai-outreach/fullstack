import { beforeEach, describe, expect, it, vi } from "vitest";
import crypto from "crypto";

const { mockPrisma, mockTx } = vi.hoisted(() => {
    const mockTx = {
        team: { update: vi.fn() },
        creditTransaction: { create: vi.fn() },
        invoice: { create: vi.fn() },
        outboxEvent: { create: vi.fn() },
        order: { updateMany: vi.fn(), findUnique: vi.fn() },
        $queryRaw: vi.fn(),
    };
    const mockPrisma = {
        creditTransaction: { findFirst: vi.fn() },
        plan: { findUnique: vi.fn() },
        invoice: { findFirst: vi.fn() },
        auditLog: { create: vi.fn() },
        outboxEvent: { create: vi.fn(), findUnique: vi.fn() },
        order: { findFirst: vi.fn() },
        $executeRaw: vi.fn(),
        $transaction: vi.fn(),
    };
    return { mockPrisma, mockTx };
});

vi.mock("@/lib/db", () => ({ prisma: mockPrisma }));

const { mockFetchOrder, delivered } = vi.hoisted(() => ({ mockFetchOrder: vi.fn(), delivered: { payment: null as any } }));
vi.mock("@/lib/razorpay", () => ({ razorpay: { orders: { fetch: mockFetchOrder } }, isRazorpayConfigured: true }));

const WEBHOOK_SECRET = "test_webhook_secret";

function signedRequest(body: any) {
    delivered.payment = body.payload?.payment?.entity;
    const rawBody = JSON.stringify(body);
    const signature = crypto.createHmac("sha256", WEBHOOK_SECRET).update(rawBody).digest("hex");
    return new Request("http://localhost/webhooks/razorpay", {
        method: "POST",
        headers: { "x-razorpay-signature": signature, "content-type": "application/json" },
        body: rawBody,
    });
}

// By default the order on Razorpay's side matches what the payment says, as it does for our own checkout.
// At file level so every block below gets it, whether or not the others run first.
beforeEach(() => {
    mockFetchOrder.mockReset().mockImplementation(async () => ({ amount: delivered.payment.amount, notes: delivered.payment.notes }));
});

describe("/webhooks/razorpay", () => {
    beforeEach(() => {
        vi.clearAllMocks();
        process.env["RAZORPAY_WEBHOOK_SECRET"] = WEBHOOK_SECRET;
        mockPrisma.creditTransaction.findFirst.mockResolvedValue(null);
        mockPrisma.invoice.findFirst.mockResolvedValue(null);
        mockPrisma.auditLog.create.mockResolvedValue({});
        // The real addCredits/createInvoice run against this mocked tx client, so
        // the credit-grant-then-invoice flow (and its P2002 propagation) is
        // exercised for real rather than stubbed out at the addCredits boundary.
        mockPrisma.$transaction.mockImplementation((cb: any) => cb(mockTx));
        mockTx.team.update.mockResolvedValue({});
        mockTx.creditTransaction.create.mockResolvedValue({});
        mockTx.invoice.create.mockResolvedValue({});
        mockTx.$queryRaw.mockResolvedValue([{ id: "sub-1" }]);
        mockPrisma.order.findFirst.mockResolvedValue(null);
    });

    describe("trusts the order, not the payment's notes", () => {
        const deliver = async (entity: Record<string, unknown>) => {
            const { POST } = await import("./route");
            return POST(signedRequest({ event: "payment.captured", payload: { payment: { entity: { id: "pay_f", amount: 100, currency: "INR", ...entity } } } }) as any);
        };
        const forged = { teamId: "team-1", type: "topup", credits: "1000000" };

        it("grants nothing for a payment that has no order", async () => {
            expect((await deliver({ notes: forged })).status).toBe(200);
            expect(mockPrisma.$transaction).not.toHaveBeenCalled();
        });

        it("grants what the order says, not what the payment claims", async () => {
            mockFetchOrder.mockResolvedValue({ amount: 100, notes: { teamId: "team-1", type: "topup", credits: "5" } });

            await deliver({ order_id: "order_f", notes: forged });

            expect(mockTx.creditTransaction.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ amount: 5 }) }));
        });

        it("grants nothing and records it when the amount paid is not the order's amount", async () => {
            mockFetchOrder.mockResolvedValue({ amount: 99900, notes: forged });

            await deliver({ order_id: "order_f", notes: {} });

            expect(mockPrisma.$transaction).not.toHaveBeenCalled();
            expect(mockPrisma.auditLog.create).toHaveBeenCalled();
        });

        it("500s, so Razorpay retries, when the order cannot be read", async () => {
            mockFetchOrder.mockRejectedValue(new Error("network"));

            expect((await deliver({ order_id: "order_f", notes: forged })).status).toBe(500);
            expect(mockPrisma.$transaction).not.toHaveBeenCalled();
        });
    });

    it("rejects a mismatched-length signature with 400 instead of throwing", async () => {
        const { POST } = await import("./route");
        const rawBody = JSON.stringify({
            event: "payment.captured",
            payload: { payment: { entity: { id: "pay_1", order_id: "order_1", amount: 1000, notes: {} } } },
        });

        const response = await POST(new Request("http://localhost/webhooks/razorpay", {
            method: "POST",
            headers: { "x-razorpay-signature": "short", "content-type": "application/json" },
            body: rawBody,
        }) as any);

        expect(response.status).toBe(400);
        expect(mockPrisma.$transaction).not.toHaveBeenCalled();
    });

    it("grants the plan's monthly credits, upserts a Subscription, and invoices using the GST snapshotted at order-creation time", async () => {
        mockPrisma.plan.findUnique.mockResolvedValue({ id: "plan-growth", name: "GROWTH", creditsPerMonth: 2500 });

        const { POST } = await import("./route");
        // amount (11682) is what checkout actually charged: 9900 base + 1782 CGST/SGST added on top.
        const response = await POST(signedRequest({
            event: "payment.captured",
            payload: {
                payment: {
                    entity: {
                        id: "pay_123",
                        order_id: "order_123",
                        amount: 11682,
                        currency: "USD",
                        notes: {
                            teamId: "team-1", userId: "user-1", planId: "plan-growth", country: "IN", state: "Delhi",
                            taxableValue: 9900, taxAmount: 1782, taxType: "CGST_SGST", taxRate: 18,
                        },
                    },
                },
            },
        }) as any);

        expect(response.status).toBe(200);
        expect(mockTx.team.update).toHaveBeenCalledWith(expect.objectContaining({
            where: { id: "team-1" },
            data: { credits: { increment: 2500 } },
        }));
        expect(mockTx.creditTransaction.create).toHaveBeenCalledWith(expect.objectContaining({
            data: expect.objectContaining({ teamId: "team-1", amount: 2500, paymentId: "pay_123", type: "subscription" }),
        }));
        const [strings, userId, planId] = mockTx.$queryRaw.mock.calls[0];
        expect(strings.join("")).toContain('INSERT INTO "Subscription"');
        expect(userId).toBe("user-1");
        expect(planId).toBe("plan-growth");
        expect(mockTx.invoice.create).toHaveBeenCalledWith(expect.objectContaining({
            data: expect.objectContaining({
                invoiceNumber: "INV-pay_123",
                teamId: "team-1",
                userId: "user-1",
                subscriptionId: "sub-1",
                amount: 11682,
                currency: "USD",
                taxableValue: 9900,
                taxAmount: 1782,
                taxType: "CGST_SGST",
                taxRate: 18,
                billingCountry: "IN",
                billingState: "Delhi",
                status: "paid",
            }),
        }));
    });

    it("invoices with IGST for a customer outside Delhi", async () => {
        mockPrisma.plan.findUnique.mockResolvedValue({ id: "plan-pro", name: "PRO", creditsPerMonth: 500 });

        const { POST } = await import("./route");
        await POST(signedRequest({
            event: "payment.captured",
            payload: {
                payment: {
                    entity: {
                        id: "pay_mh",
                        order_id: "order_mh",
                        amount: 5782,
                        currency: "USD",
                        notes: {
                            teamId: "team-1", userId: "user-1", planId: "plan-pro", country: "IN", state: "Maharashtra",
                            taxableValue: 4900, taxAmount: 882, taxType: "IGST", taxRate: 18,
                        },
                    },
                },
            },
        }) as any);

        expect(mockTx.invoice.create).toHaveBeenCalledWith(expect.objectContaining({
            data: expect.objectContaining({ taxType: "IGST", taxRate: 18 }),
        }));
    });

    it("invoices with no GST for a non-India customer (zero-rated export of services)", async () => {
        mockPrisma.plan.findUnique.mockResolvedValue({ id: "plan-pro", name: "PRO", creditsPerMonth: 500 });

        const { POST } = await import("./route");
        await POST(signedRequest({
            event: "payment.captured",
            payload: {
                payment: {
                    entity: {
                        id: "pay_us",
                        order_id: "order_us",
                        amount: 4900,
                        currency: "USD",
                        notes: {
                            teamId: "team-1", userId: "user-1", planId: "plan-pro", country: "US",
                            taxableValue: 4900, taxAmount: 0, taxType: "NONE", taxRate: null,
                        },
                    },
                },
            },
        }) as any);

        expect(mockTx.invoice.create).toHaveBeenCalledWith(expect.objectContaining({
            data: expect.objectContaining({
                taxableValue: 4900,
                taxAmount: 0,
                taxType: "NONE",
                taxRate: null,
            }),
        }));
    });

    it("falls back to extracting GST from the charged amount when notes carry no order-time tax snapshot", async () => {
        // Simulates a payment whose notes never went through checkout/topup (e.g. a
        // manually created Razorpay payment link) - no taxableValue/taxAmount to read.
        mockPrisma.plan.findUnique.mockResolvedValue({ id: "plan-pro", name: "PRO", creditsPerMonth: 500 });

        const { POST } = await import("./route");
        await POST(signedRequest({
            event: "payment.captured",
            payload: {
                payment: {
                    entity: {
                        id: "pay_legacy",
                        order_id: "order_legacy",
                        amount: 9900,
                        currency: "USD",
                        notes: { teamId: "team-1", userId: "user-1", planId: "plan-pro", country: "IN", state: "Delhi" },
                    },
                },
            },
        }) as any);

        expect(mockTx.invoice.create).toHaveBeenCalledWith(expect.objectContaining({
            data: expect.objectContaining({
                taxableValue: 8390, // extracted from the already-charged 9900 as tax-inclusive
                taxAmount: 1510,
                taxType: "CGST_SGST",
                taxRate: 18,
            }),
        }));
    });

    it("does not grant credits twice for a retried webhook delivery of the same payment", async () => {
        mockPrisma.creditTransaction.findFirst.mockResolvedValue({ id: "existing-tx" });

        const { POST } = await import("./route");
        const response = await POST(signedRequest({
            event: "payment.captured",
            payload: {
                payment: {
                    entity: {
                        id: "pay_dup",
                        order_id: "order_dup",
                        amount: 50000,
                        notes: { teamId: "team-1", type: "topup", credits: "500" },
                    },
                },
            },
        }) as any);

        expect(response.status).toBe(200);
        expect(mockPrisma.$transaction).not.toHaveBeenCalled();
    });

    it("does not create a duplicate invoice when two concurrent deliveries both pass the pre-check but the DB rejects the second credit grant", async () => {
        // Simulates the race CodeAnt flagged: the findFirst pre-check is a separate
        // read from the write, so both concurrent deliveries can see !existing. The
        // real guard is the unique constraint on CreditTransaction.paymentId - here
        // simulated by the tx's own creditTransaction.create rejecting with P2002,
        // which should propagate out of addCredits and be caught as "already done".
        const conflict = Object.assign(new Error("Unique constraint failed"), { code: "P2002" });
        mockTx.creditTransaction.create.mockRejectedValue(conflict);

        const { POST } = await import("./route");
        const response = await POST(signedRequest({
            event: "payment.captured",
            payload: {
                payment: {
                    entity: {
                        id: "pay_race",
                        order_id: "order_race",
                        amount: 50000,
                        notes: { teamId: "team-1", type: "topup", credits: "500", userId: "user-1" },
                    },
                },
            },
        }) as any);

        expect(response.status).toBe(200);
        expect(mockTx.invoice.create).not.toHaveBeenCalled();
    });

    it("rolls back the credit grant (500, so Razorpay retries) when invoice creation fails for a reason other than a duplicate", async () => {
        // The whole point of running these in one transaction: a transient failure
        // here must not leave the payment credited with no invoice and no way for
        // a retry to notice, which is what happened before this fix.
        mockTx.invoice.create.mockRejectedValue(new Error("connection reset"));

        const { POST } = await import("./route");
        const response = await POST(signedRequest({
            event: "payment.captured",
            payload: {
                payment: {
                    entity: {
                        id: "pay_transient",
                        order_id: "order_transient",
                        amount: 50000,
                        notes: { teamId: "team-1", type: "topup", credits: "500", userId: "user-1" },
                    },
                },
            },
        }) as any);

        expect(response.status).toBe(500);
    });

    it("does not re-create an invoice on retry for a zero-credit plan (no CreditTransaction exists to guard on)", async () => {
        mockPrisma.plan.findUnique.mockResolvedValue({ id: "plan-free", name: "FREE", creditsPerMonth: 0 });
        // No CreditTransaction was ever written for this payment (credits = 0), but the
        // invoice from the first delivery is now findable by paymentId.
        mockPrisma.invoice.findFirst.mockResolvedValue({ id: "inv-existing" });

        const { POST } = await import("./route");
        const response = await POST(signedRequest({
            event: "payment.captured",
            payload: {
                payment: {
                    entity: {
                        id: "pay_free",
                        order_id: "order_free",
                        amount: 0,
                        currency: "USD",
                        notes: { teamId: "team-1", userId: "user-1", planId: "plan-free", country: "IN", state: "Delhi" },
                    },
                },
            },
        }) as any);

        expect(response.status).toBe(200);
        expect(mockPrisma.$transaction).not.toHaveBeenCalled();
    });

    it("does not create a duplicate subscription invoice when the concurrent credit grant loses the race", async () => {
        mockPrisma.plan.findUnique.mockResolvedValue({ id: "plan-growth", name: "GROWTH", creditsPerMonth: 2500 });
        const conflict = Object.assign(new Error("Unique constraint failed"), { code: "P2002" });
        mockTx.creditTransaction.create.mockRejectedValue(conflict);

        const { POST } = await import("./route");
        const response = await POST(signedRequest({
            event: "payment.captured",
            payload: {
                payment: {
                    entity: {
                        id: "pay_sub_race",
                        order_id: "order_sub_race",
                        amount: 9900,
                        currency: "USD",
                        notes: { teamId: "team-1", userId: "user-1", planId: "plan-growth", country: "US" },
                    },
                },
            },
        }) as any);

        expect(response.status).toBe(200);
        expect(mockTx.$queryRaw).not.toHaveBeenCalled();
        expect(mockTx.invoice.create).not.toHaveBeenCalled();
    });

    it("extends the subscription via a single atomic INSERT ... ON CONFLICT statement, not a separate read-then-write", async () => {
        // The period math (GREATEST(currentPeriodEnd, NOW()) + 30 days) is computed
        // by Postgres inside this one statement specifically so that two concurrent
        // deliveries for different payments serialize on the row instead of both
        // reading the same currentPeriodEnd and overwriting each other. That can't
        // be exercised against a mocked client - assert the statement shape and
        // params instead, and rely on the DB to do the arithmetic correctly.
        mockPrisma.plan.findUnique.mockResolvedValue({ id: "plan-growth", name: "GROWTH", creditsPerMonth: 2500 });

        const { POST } = await import("./route");
        await POST(signedRequest({
            event: "payment.captured",
            payload: {
                payment: {
                    entity: {
                        id: "pay_renew",
                        order_id: "order_renew",
                        amount: 9900,
                        currency: "USD",
                        notes: { teamId: "team-1", userId: "user-1", planId: "plan-growth", country: "US" },
                    },
                },
            },
        }) as any);

        const [strings, userId, planId, periodDays] = mockTx.$queryRaw.mock.calls[0];
        const sql = strings.join("");
        expect(userId).toBe("user-1");
        expect(planId).toBe("plan-growth");
        expect(sql).toContain("ON CONFLICT");
        expect(sql).toContain("GREATEST");
        // The period length is a parameter now (30 days for a monthly order, 365 for a yearly one).
        expect(sql).toContain("* INTERVAL '1 day'");
        expect(periodDays).toBe(30);
    });

    it("acknowledges malformed notes with 200 and performs no database work", async () => {
        const { POST } = await import("./route");
        const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
        const response = await POST(signedRequest({
            event: "payment.captured",
            payload: {
                payment: {
                    entity: {
                        id: "pay_bad_notes",
                        order_id: "order_bad_notes",
                        amount: 9900,
                        notes: { teamId: "x'; DROP TABLE \"Team\";--", type: "topup", credits: "DROP TABLE" },
                    },
                },
            },
        }) as any);
        errorSpy.mockRestore();

        expect(response.status).toBe(200);
        expect(mockPrisma.order.findFirst).not.toHaveBeenCalled();
        expect(mockPrisma.creditTransaction.findFirst).not.toHaveBeenCalled();
        expect(mockPrisma.plan.findUnique).not.toHaveBeenCalled();
        expect(mockPrisma.$transaction).not.toHaveBeenCalled();
    });

    it("ignores a subscription payment whose planId does not match a known plan", async () => {
        mockPrisma.plan.findUnique.mockResolvedValue(null);

        const { POST } = await import("./route");
        const response = await POST(signedRequest({
            event: "payment.captured",
            payload: {
                payment: {
                    entity: {
                        id: "pay_bad_plan",
                        order_id: "order_bad_plan",
                        amount: 9900,
                        notes: { teamId: "team-1", userId: "user-1", planId: "does-not-exist" },
                    },
                },
            },
        }) as any);

        expect(response.status).toBe(200);
        expect(mockPrisma.$transaction).not.toHaveBeenCalled();
    });

    it("500s (for a Razorpay retry) when the unrecognized-plan audit write itself fails", async () => {
        mockPrisma.plan.findUnique.mockResolvedValue(null);
        mockPrisma.auditLog.create.mockRejectedValue(new Error("db unavailable"));

        const { POST } = await import("./route");
        const response = await POST(signedRequest({
            event: "payment.captured",
            payload: {
                payment: {
                    entity: {
                        id: "pay_bad_plan_audit_fails",
                        order_id: "order_bad_plan_audit_fails",
                        amount: 9900,
                        notes: { teamId: "team-1", userId: "user-1", planId: "does-not-exist" },
                    },
                },
            },
        }) as any);

        expect(response.status).toBe(500);
    });

    describe("Route checkout orders", () => {
        it("captures the order and publishes ORDER_CAPTURED, bypassing the credit-grant flow entirely", async () => {
            mockPrisma.order.findFirst.mockResolvedValue({ id: "order-1" });
            mockTx.order.updateMany.mockResolvedValue({ count: 1 });
            mockTx.order.findUnique.mockResolvedValue({
                id: "order-1", teamId: "team-1", productId: "prod-1", customerEmail: "buyer@example.com", amount: 5000,
            });

            const { POST } = await import("./route");
            const response = await POST(signedRequest({
                event: "payment.captured",
                payload: {
                    payment: {
                        entity: { id: "pay_route_1", order_id: "rzp_order_1", amount: 5000, notes: { checkoutOrderId: "order-1" } },
                    },
                },
            }) as any);

            expect(response.status).toBe(200);
            expect(mockPrisma.order.findFirst).toHaveBeenCalledWith({ where: { gateway: "RAZORPAY", gatewaySessionId: "rzp_order_1" }, select: { id: true } });
            expect(mockTx.order.updateMany).toHaveBeenCalledWith({
                where: { id: "order-1", status: "PENDING", gateway: "RAZORPAY", gatewaySessionId: "rzp_order_1", amount: 5000 },
                data: { status: "CAPTURED", gatewayPaymentId: "pay_route_1" },
            });
            expect(mockTx.outboxEvent.create).toHaveBeenCalledWith(expect.objectContaining({
                data: expect.objectContaining({ eventType: "ORDER_CAPTURED", teamId: "team-1", idempotencyKey: "razorpay_order_order-1" }),
            }));
            expect(mockPrisma.creditTransaction.findFirst).not.toHaveBeenCalled();
        });

        it("finds the order by its Razorpay order id even when the payment carries no notes", async () => {
            mockPrisma.order.findFirst.mockResolvedValue({ id: "order-3" });
            mockTx.order.updateMany.mockResolvedValue({ count: 1 });
            mockTx.order.findUnique.mockResolvedValue({ id: "order-3", teamId: "team-1", productId: "prod-1", customerEmail: null, amount: 5000 });

            const { POST } = await import("./route");
            const response = await POST(signedRequest({
                event: "payment.captured",
                payload: { payment: { entity: { id: "pay_route_3", order_id: "rzp_order_3", amount: 5000, notes: [] } } },
            }) as any);

            expect(response.status).toBe(200);
            expect(mockTx.order.updateMany).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ id: "order-3" }) }));
            expect(mockTx.outboxEvent.create).toHaveBeenCalled();
            expect(mockPrisma.creditTransaction.findFirst).not.toHaveBeenCalled();
        });

        it("never captures an order named only in payment notes, and doesn't fall into the billing flow", async () => {
            const { POST } = await import("./route");
            const response = await POST(signedRequest({
                event: "payment.captured",
                payload: { payment: { entity: { id: "pay_x", order_id: "rzp_order_other", amount: 100, notes: { checkoutOrderId: "order-victim" } } } },
            }) as any);

            expect(response.status).toBe(200);
            expect(mockPrisma.$transaction).not.toHaveBeenCalled();
            expect(mockTx.order.updateMany).not.toHaveBeenCalled();
            expect(mockPrisma.creditTransaction.findFirst).not.toHaveBeenCalled();
        });

        it("does not re-publish when the order is no longer PENDING or the amount differs (no-op)", async () => {
            mockPrisma.order.findFirst.mockResolvedValue({ id: "order-2" });
            mockTx.order.updateMany.mockResolvedValue({ count: 0 });
            mockTx.order.findUnique.mockResolvedValue({ id: "order-2", teamId: "team-1", gatewayPaymentId: "pay_route_2" });

            const { POST } = await import("./route");
            const response = await POST(signedRequest({
                event: "payment.captured",
                payload: {
                    payment: {
                        entity: { id: "pay_route_2", order_id: "rzp_order_2", amount: 5000, notes: { checkoutOrderId: "order-2" } },
                    },
                },
            }) as any);

            expect(response.status).toBe(200);
            expect(mockTx.outboxEvent.create).not.toHaveBeenCalled();
            // A retry of an already-applied payment is not a problem worth recording.
            expect(mockPrisma.auditLog.create).not.toHaveBeenCalled();
        });

        it("records a durable audit entry when a captured payment could not be applied to its order", async () => {
            mockPrisma.order.findFirst.mockResolvedValue({ id: "order-4" });
            mockTx.order.updateMany.mockResolvedValue({ count: 0 });
            mockTx.order.findUnique.mockResolvedValue({ id: "order-4", teamId: "team-1", status: "PENDING", gatewayPaymentId: null, amount: 9999 });

            const { POST } = await import("./route");
            const response = await POST(signedRequest({
                event: "payment.captured",
                payload: { payment: { entity: { id: "pay_route_4", order_id: "rzp_order_4", amount: 5000, currency: "INR", notes: {} } } },
            }) as any);

            expect(response.status).toBe(200);
            expect(mockPrisma.auditLog.create).toHaveBeenCalledWith(expect.objectContaining({
                data: expect.objectContaining({ action: "WEBHOOK_ORDER_NOT_APPLIED", orgId: "team-1" }),
            }));
        });

        it("500s (so Razorpay retries) when that audit entry cannot be written", async () => {
            mockPrisma.order.findFirst.mockResolvedValue({ id: "order-5" });
            mockTx.order.updateMany.mockResolvedValue({ count: 0 });
            mockTx.order.findUnique.mockResolvedValue({ id: "order-5", teamId: "team-1", status: "PENDING", gatewayPaymentId: null, amount: 9999 });
            mockPrisma.auditLog.create.mockRejectedValue(new Error("db unavailable"));

            const { POST } = await import("./route");
            const response = await POST(signedRequest({
                event: "payment.captured",
                payload: { payment: { entity: { id: "pay_route_5", order_id: "rzp_order_5", amount: 5000, notes: {} } } },
            }) as any);

            expect(response.status).toBe(500);
        });

        it("does not crash on a captured payment that has no notes at all", async () => {
            const { POST } = await import("./route");
            const response = await POST(signedRequest({
                event: "payment.captured",
                payload: { payment: { entity: { id: "pay_no_notes", order_id: "rzp_none", amount: 100 } } },
            }) as any);

            expect(response.status).toBe(200);
        });
    });
});

// What a refund does to an order is checked with a real database in refund.db.test.ts.
describe("/webhooks/razorpay refunds", () => {
    const payment = { id: "pay_r", order_id: "order_r", amount: 5000, amount_refunded: 1500, captured: true };
    const refund = (entity: unknown) => ({ event: "refund.processed", payload: { refund: { entity: { id: "rfnd_1", amount: 500 } }, payment: { entity } } });
    const deliver = async (body: unknown) => {
        const { POST } = await import("./route");
        return POST(signedRequest(body) as any);
    };

    beforeEach(() => {
        vi.clearAllMocks();
        process.env["RAZORPAY_WEBHOOK_SECRET"] = WEBHOOK_SECRET;
        mockPrisma.order.findFirst.mockResolvedValue({ id: "order-1", teamId: "team-1", gatewayPaymentId: "pay_r" });
        mockPrisma.auditLog.create.mockResolvedValue({});
    });

    it("refuses a wrong signature before reading anything", async () => {
        const { POST } = await import("./route");
        const request = signedRequest(refund(payment));
        request.headers.set("x-razorpay-signature", "0".repeat(64));
        expect((await POST(request as any)).status).toBe(400);
        expect(mockPrisma.order.findFirst).not.toHaveBeenCalled();
        expect(mockPrisma.$executeRaw).not.toHaveBeenCalled();
    });

    it("writes once for a refund of an order's payment, and asks Razorpay nothing", async () => {
        expect((await deliver(refund(payment))).status).toBe(200);
        expect(mockPrisma.$executeRaw).toHaveBeenCalledTimes(1);
        expect(mockFetchOrder).not.toHaveBeenCalled();
        expect(mockPrisma.auditLog.create).not.toHaveBeenCalled();
        expect(mockPrisma.outboxEvent.create).not.toHaveBeenCalled();
    });

    it.each([
        ["no payload", { event: "refund.processed" }],
        ["no payment", { event: "refund.processed", payload: { refund: { entity: { id: "rfnd_1", amount: 500 } } } }],
        ["no running total", refund({ ...payment, amount_refunded: undefined })],
        ["a total that is not a whole number", refund({ ...payment, amount_refunded: 10.5 })],
        ["a negative total", refund({ ...payment, amount_refunded: -1 })],
        ["a total as text", refund({ ...payment, amount_refunded: "1500" })],
        ["no payment id", refund({ ...payment, id: undefined })],
        ["nothing saying it was captured", refund({ ...payment, captured: undefined })],
    ])("accepts a broken event with no change, and logs it: %s", async (_name, body) => {
        const logged = vi.spyOn(console, "error").mockImplementation(() => {});
        expect((await deliver(body)).status).toBe(200);
        expect(logged.mock.calls.map(([first]) => first)).toEqual(["razorpay_webhook_invalid_refund"]);
        expect(mockPrisma.order.findFirst).not.toHaveBeenCalled();
        expect(mockPrisma.$executeRaw).not.toHaveBeenCalled();
        logged.mockRestore();
    });

    it("answers 500, so Razorpay tries again, when the refund or its audit entry can't be saved", async () => {
        const logged = vi.spyOn(console, "error").mockImplementation(() => {});
        mockPrisma.$executeRaw.mockRejectedValueOnce(new Error("db unavailable"));
        expect((await deliver(refund(payment))).status).toBe(500);
        mockPrisma.order.findFirst.mockResolvedValueOnce(null).mockResolvedValueOnce({ id: "order-1", teamId: "team-1", gatewayPaymentId: null });
        mockPrisma.auditLog.create.mockRejectedValueOnce(new Error("db unavailable"));
        expect((await deliver(refund(payment))).status).toBe(500);
        expect(logged).toHaveBeenCalledWith("Razorpay Webhook Error:", expect.objectContaining({ message: "db unavailable" }));
        logged.mockRestore();
    });

    it("applies the refund when the payment is recorded between the two lookups", async () => {
        mockPrisma.order.findFirst.mockResolvedValueOnce(null);
        await deliver(refund(payment));
        expect(mockPrisma.order.findFirst).toHaveBeenCalledTimes(2);
        expect(mockPrisma.$executeRaw).toHaveBeenCalledTimes(1);
        expect(mockPrisma.auditLog.create).not.toHaveBeenCalled();
    });
});

describe("/webhooks/razorpay yearly subscriptions", () => {
    beforeEach(() => {
        vi.clearAllMocks();
        process.env["RAZORPAY_WEBHOOK_SECRET"] = WEBHOOK_SECRET;
        mockPrisma.creditTransaction.findFirst.mockResolvedValue(null);
        mockPrisma.invoice.findFirst.mockResolvedValue(null);
        mockPrisma.order.findFirst.mockResolvedValue(null);
        mockPrisma.$transaction.mockImplementation((cb: any) => cb(mockTx));
        mockTx.team.update.mockResolvedValue({});
        mockTx.creditTransaction.create.mockResolvedValue({});
        mockTx.invoice.create.mockResolvedValue({});
        mockTx.$queryRaw.mockResolvedValue([{ id: "sub-1" }]);
        mockPrisma.plan.findUnique.mockResolvedValue({ id: "plan-pro", name: "PRO", creditsPerMonth: 500 });
    });

    const payment = (interval?: string) => signedRequest({
        event: "payment.captured",
        payload: {
            payment: {
                entity: {
                    id: "pay_year", order_id: "order_year", amount: 6265682, currency: "INR",
                    notes: {
                        teamId: "team-1", userId: "user-1", planId: "plan-pro", country: "IN", state: "Delhi",
                        taxableValue: 5309900, taxAmount: 955782, taxType: "CGST_SGST", taxRate: 18,
                        ...(interval ? { interval } : {}),
                    },
                },
            },
        },
    });

    // Values of the Subscription upsert, in the order they appear in the SQL.
    const upsertValues = () => {
        const [, userId, planId, periodDays, interval, isYearly, grantDays, teamId, seats, renewDays] = mockTx.$queryRaw.mock.calls[0];
        return { userId, planId, periodDays, interval, isYearly, grantDays, teamId, seats, renewDays };
    };

    it("extends a yearly order by 365 days, grants only the first month's credits, and schedules the next grant", async () => {
        const { POST } = await import("./route");
        const response = await POST(payment("year") as any);

        expect(response.status).toBe(200);
        expect(upsertValues()).toMatchObject({ periodDays: 365, renewDays: 365, interval: "YEAR", isYearly: true, grantDays: 30, teamId: "team-1" });
        expect(mockTx.team.update).toHaveBeenCalledTimes(1);
        expect(mockTx.team.update).toHaveBeenCalledWith(expect.objectContaining({ data: { credits: { increment: 500 } } }));
        expect(mockTx.invoice.create).toHaveBeenCalledWith(expect.objectContaining({
            data: expect.objectContaining({ description: expect.stringContaining("yearly subscription"), amount: 6265682 }),
        }));
    });

    it("treats an order with no interval in its notes as monthly: 30 days, no scheduled grant", async () => {
        const { POST } = await import("./route");
        await POST(payment() as any);

        expect(upsertValues()).toMatchObject({ periodDays: 30, renewDays: 30, interval: "MONTH", isYearly: false });
    });

    it("treats an order from before per-seat pricing (no seats in its notes) as one seat", async () => {
        const { POST } = await import("./route");
        await POST(payment() as any);

        expect(upsertValues().seats).toBe(1);
        expect(mockTx.team.update).toHaveBeenCalledWith(expect.objectContaining({ data: { credits: { increment: 500 } } }));
    });
});

describe("/webhooks/razorpay per-seat plans", () => {
    beforeEach(() => {
        vi.clearAllMocks();
        vi.useRealTimers();
        process.env["RAZORPAY_WEBHOOK_SECRET"] = WEBHOOK_SECRET;
        mockPrisma.creditTransaction.findFirst.mockResolvedValue(null);
        mockPrisma.invoice.findFirst.mockResolvedValue(null);
        mockPrisma.order.findFirst.mockResolvedValue(null);
        mockPrisma.$transaction.mockImplementation((cb: any) => cb(mockTx));
        mockTx.team.update.mockResolvedValue({});
        mockTx.creditTransaction.create.mockResolvedValue({});
        mockTx.invoice.create.mockResolvedValue({});
        (mockTx as any).subscription = { update: vi.fn().mockResolvedValue({}) };
        mockPrisma.plan.findUnique.mockResolvedValue({ id: "plan-growth", name: "GROWTH", creditsPerMonth: 2500 });
    });

    const captured = (notes: Record<string, unknown>) => signedRequest({
        event: "payment.captured",
        payload: { payment: { entity: { id: "pay_seat", order_id: "order_seat", amount: 35046, currency: "INR", notes } } },
    });

    it("grants a month's credits for every seat paid for and records the seats on the subscription", async () => {
        mockTx.$queryRaw.mockResolvedValue([{ id: "sub-1" }]);
        const { POST } = await import("./route");

        const response = await POST(captured({
            teamId: "team-1", userId: "user-1", planId: "plan-growth", country: "IN", state: "Delhi", seats: "3",
            taxableValue: 29700, taxAmount: 5346, taxType: "CGST_SGST", taxRate: 18,
        }) as any);

        expect(response.status).toBe(200);
        expect(mockTx.team.update).toHaveBeenCalledWith(expect.objectContaining({ data: { credits: { increment: 7500 } } }));
        const values = mockTx.$queryRaw.mock.calls[0];
        expect(values[8]).toBe(3);
    });

    it("adds paid seats to the running subscription with the rest of the month's share of their credits", async () => {
        const periodEnd = new Date(Date.now() + 15 * 24 * 60 * 60 * 1000); // half of a 30-day month left
        mockTx.$queryRaw.mockResolvedValue([{ id: "sub-1", seats: 2, currentPeriodEnd: periodEnd, nextCreditGrantAt: null, creditsPerMonth: 2500, planName: "GROWTH" }]);
        const { POST } = await import("./route");

        const response = await POST(captured({
            type: "seats", teamId: "team-1", userId: "user-1", planId: "plan-growth", subscriptionId: "sub-1", seats: "4",
            country: "IN", state: "Delhi", taxableValue: 9900, taxAmount: 1782, taxType: "CGST_SGST", taxRate: 18,
        }) as any);

        expect(response.status).toBe(200);
        expect((mockTx as any).subscription.update).toHaveBeenCalledWith({ where: { id: "sub-1" }, data: { seats: 4 } });
        const granted = mockTx.team.update.mock.calls[0][0].data.credits.increment;
        // Two added seats x 2500 credits x about half a month, rounded down.
        expect(granted).toBeGreaterThanOrEqual(2499);
        expect(granted).toBeLessThanOrEqual(2500);
        expect(mockTx.invoice.create).toHaveBeenCalledWith(expect.objectContaining({
            data: expect.objectContaining({ type: "seats", subscriptionId: "sub-1", amount: 35046, taxableValue: 9900 }),
        }));
    });

    it("records the payment but adds nothing when the subscription already has those seats", async () => {
        mockTx.$queryRaw.mockResolvedValue([{ id: "sub-1", seats: 4, currentPeriodEnd: new Date(Date.now() + 86400000), nextCreditGrantAt: null, creditsPerMonth: 2500, planName: "GROWTH" }]);
        const { POST } = await import("./route");

        const response = await POST(captured({
            type: "seats", teamId: "team-1", userId: "user-1", subscriptionId: "sub-1", seats: "4", country: "IN", state: "Delhi",
            taxableValue: 9900, taxAmount: 1782, taxType: "CGST_SGST", taxRate: 18,
        }) as any);

        expect(response.status).toBe(200);
        expect((mockTx as any).subscription.update).not.toHaveBeenCalled();
        expect(mockTx.team.update).not.toHaveBeenCalled();
        expect(mockTx.invoice.create).toHaveBeenCalledTimes(1);
    });
});
