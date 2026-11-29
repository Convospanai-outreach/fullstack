import { beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({
    context: vi.fn(),
    forbidden: vi.fn(),
    owner: vi.fn(),
    subscription: vi.fn(),
    portal: vi.fn(),
    configured: { value: true },
}));

vi.mock("@/lib/auth", () => ({ getCurrentContext: m.context }));
vi.mock("@/lib/db", () => ({ prisma: { teamMember: { findFirst: m.owner }, subscription: { findUnique: m.subscription } } }));
vi.mock("@/lib/permissions", () => ({ TeamRole: { ADMIN: "admin" }, forbiddenUnlessRole: m.forbidden }));
vi.mock("@/modules/billing/service/stripeSubscriptionGateway", () => ({
    createBillingPortalSession: m.portal,
    get isStripeConfigured() { return m.configured.value; },
}));

import { POST } from "./route";

describe("POST /billing/portal", () => {
    beforeEach(() => {
        vi.clearAllMocks();
        vi.stubEnv("NEXT_PUBLIC_APP_URL", "https://app.example");
        m.configured.value = true;
        m.context.mockResolvedValue({ userId: "user-1", teamId: "team-1" });
        m.forbidden.mockResolvedValue(null);
        m.owner.mockResolvedValue({ userId: "owner-1" });
        m.portal.mockResolvedValue("https://billing.stripe.com/session/abc");
    });

    it("opens Stripe's portal for a Stripe subscription, returning to the billing page", async () => {
        m.subscription.mockResolvedValue({ gateway: "STRIPE", externalSubscriptionId: "sub_1" });

        const res = await POST(new Request("http://localhost/billing/portal", { method: "POST" }));

        expect(await res.json()).toEqual({ url: "https://billing.stripe.com/session/abc" });
        expect(m.portal).toHaveBeenCalledWith("sub_1", "https://app.example/billing");
    });

    it("sends a Razorpay subscriber to the billing page without calling Stripe", async () => {
        m.subscription.mockResolvedValue({ gateway: "RAZORPAY", externalSubscriptionId: null });

        const res = await POST(new Request("http://localhost/billing/portal", { method: "POST" }));

        expect(await res.json()).toEqual({ url: "https://app.example/billing" });
        expect(m.portal).not.toHaveBeenCalled();
    });

    it("says billing management is unavailable for a Stripe subscription when Stripe isn't configured", async () => {
        m.configured.value = false;
        m.subscription.mockResolvedValue({ gateway: "STRIPE", externalSubscriptionId: "sub_1" });

        const res = await POST(new Request("http://localhost/billing/portal", { method: "POST" }));

        expect(res.status).toBe(503);
        expect(m.portal).not.toHaveBeenCalled();
    });

    it("refuses a team member below admin", async () => {
        m.forbidden.mockResolvedValue(new Response(null, { status: 403 }));

        const res = await POST(new Request("http://localhost/billing/portal", { method: "POST" }));

        expect(res.status).toBe(403);
        expect(m.portal).not.toHaveBeenCalled();
    });
});
