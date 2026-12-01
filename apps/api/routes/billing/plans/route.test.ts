import { beforeEach, describe, expect, it, vi } from "vitest";

const { mockPrisma, mockDodoOn, mockProductId } = vi.hoisted(() => ({
    mockPrisma: { plan: { findMany: vi.fn() } },
    mockDodoOn: vi.fn(),
    mockProductId: vi.fn(),
}));
vi.mock("@/lib/db", () => ({ prisma: mockPrisma }));
vi.mock("@/lib/dodo", () => ({ dodoProductId: mockProductId }));
vi.mock("@/modules/billing/service/seats", () => ({ isDodoCheckoutOn: mockDodoOn }));

const PLAN = { id: "p1", name: "PRO", monthlyPrice: 559900, yearlyPrice: 5289900, creditsPerMonth: 500, maxAgents: 5, features: {} };
const ENTERPRISE = { ...PLAN, id: "p3", name: "ENTERPRISE" };

describe("/billing/plans", () => {
    beforeEach(() => {
        mockDodoOn.mockResolvedValue(false);
        mockProductId.mockReturnValue("pdt_pro");
    });

    it("marks INR plans available so the pricing page shows the Indian price", async () => {
        mockPrisma.plan.findMany.mockResolvedValue([PLAN]);
        const { GET } = await import("./route");
        const body = await (await GET(new Request("http://localhost/billing/plans?country=IN"))).json();
        expect(body.currency).toBe("INR");
        expect(body.perSeat).toBe(true);
        expect(body.plans[0]).toMatchObject({ amount: 559900, yearlyAmount: 5289900, available: true, minSeats: 1 });
    });

    it("says Enterprise is sold with at least three seats", async () => {
        mockPrisma.plan.findMany.mockResolvedValue([ENTERPRISE]);
        const { GET } = await import("./route");
        const body = await (await GET(new Request("http://localhost/billing/plans?country=IN"))).json();
        expect(body.plans[0].minSeats).toBe(3);
    });

    it("marks plans unavailable outside India while Dodo checkout is off", async () => {
        mockPrisma.plan.findMany.mockResolvedValue([PLAN]);
        const { GET } = await import("./route");
        const body = await (await GET(new Request("http://localhost/billing/plans?country=US"))).json();
        expect(body.plans[0]).toMatchObject({ amount: null, available: false });
    });

    it("offers the USD seat price, monthly only, once Dodo checkout is on", async () => {
        mockDodoOn.mockResolvedValue(true);
        mockPrisma.plan.findMany.mockResolvedValue([PLAN]);
        const { GET } = await import("./route");
        const body = await (await GET(new Request("http://localhost/billing/plans?country=US"))).json();
        expect(body.currency).toBe("USD");
        expect(body.plans[0]).toMatchObject({ currency: "USD", amount: 4900, yearlyAmount: null, available: true });
    });

    it("keeps a plan unavailable abroad when it has no Dodo product", async () => {
        mockDodoOn.mockResolvedValue(true);
        mockProductId.mockReturnValue(null);
        mockPrisma.plan.findMany.mockResolvedValue([PLAN]);
        const { GET } = await import("./route");
        const body = await (await GET(new Request("http://localhost/billing/plans?country=US"))).json();
        expect(body.plans[0]).toMatchObject({ amount: null, available: false });
    });
});
