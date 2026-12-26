import { beforeEach, describe, expect, it, vi } from "vitest";
import type { NextRequest } from "next/server";

const mocks = vi.hoisted(() => ({
    currentPartner: vi.fn(),
    sync: vi.fn(),
    prisma: { partnerLink: { findMany: vi.fn() }, partnerCommission: { findMany: vi.fn() } },
}));
vi.mock("@/lib/db", () => ({ prisma: mocks.prisma }));
vi.mock("@/lib/partnerPortal", () => ({ currentPartner: mocks.currentPartner, PARTNER_SESSION_COOKIE: "partner" }));
vi.mock("@/lib/partnerCommissions", async (importOriginal) => ({
    ...(await importOriginal<typeof import("@/lib/partnerCommissions")>()),
    syncPartnerCommissions: mocks.sync,
}));

import { GET } from "./route";

const request = { cookies: { get: () => undefined } } as unknown as NextRequest;
const past = new Date("2020-01-01");
const future = new Date("2999-01-01");

beforeEach(() => {
    vi.clearAllMocks();
    mocks.currentPartner.mockResolvedValue({ id: "p1", name: "Agency" });
    mocks.sync.mockResolvedValue(undefined);
    mocks.prisma.partnerLink.findMany.mockResolvedValue([]);
    mocks.prisma.partnerCommission.findMany.mockResolvedValue([
        { partnerId: "p1", currency: "INR", amount: 500, status: "PENDING", payableAt: future },
        { partnerId: "p1", currency: "INR", amount: 300, status: "PENDING", payableAt: past },
        { partnerId: "p1", currency: "INR", amount: 200, status: "PAID", payableAt: past },
        { partnerId: "p1", currency: "INR", amount: 900, status: "CANCELLED", payableAt: past },
    ]);
});

describe("GET /api/partner/dashboard earnings", () => {
    it("returns only this partner's balances, brought up to date first", async () => {
        const body = await (await GET(request)).json();
        expect(body.earnings).toEqual([{ currency: "INR", onHold: 500, payable: 300, paid: 200 }]);
        expect(mocks.sync).toHaveBeenCalledWith(mocks.prisma, expect.any(Date), "p1");
        expect(mocks.prisma.partnerCommission.findMany.mock.calls[0]![0].where).toEqual({ partnerId: "p1" });
    });

    it("shows the last known balances when the update fails", async () => {
        mocks.sync.mockRejectedValue(new Error("down"));
        vi.spyOn(console, "error").mockImplementation(() => undefined);
        const res = await GET(request);
        expect(res.status).toBe(200);
        expect((await res.json()).earnings).toHaveLength(1);
    });

    it("reads nothing without a partner session", async () => {
        mocks.currentPartner.mockResolvedValue(null);
        expect((await GET(request)).status).toBe(401);
        expect(mocks.prisma.partnerCommission.findMany).not.toHaveBeenCalled();
    });
});
