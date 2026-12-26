import { beforeEach, describe, expect, it, vi } from "vitest";
import type { NextRequest } from "next/server";

const { mocks, mockPrisma } = vi.hoisted(() => ({
    mocks: {
        applyRateLimit: vi.fn(),
        referralsEnabled: vi.fn(),
        createPartnerLoginToken: vi.fn(),
        sendPartnerLoginEmail: vi.fn(),
        consumePartnerLoginToken: vi.fn(),
        currentPartner: vi.fn(),
    },
    mockPrisma: { partner: { findUnique: vi.fn() }, partnerLink: { findMany: vi.fn() }, partnerCommission: { findMany: vi.fn(async () => []) }, teamReferral: { findMany: vi.fn(async () => []) } },
}));
vi.mock("@/lib/rateLimit", () => ({ applyRateLimit: mocks.applyRateLimit, RATE_LIMITS: { AUTH: {} } }));
vi.mock("@/lib/referrals", () => ({ referralsEnabled: mocks.referralsEnabled }));
vi.mock("@/lib/db", () => ({ prisma: mockPrisma }));
vi.mock("@/lib/partnerPortal", async (importOriginal) => ({
    ...(await importOriginal<typeof import("@/lib/partnerPortal")>()),
    createPartnerLoginToken: mocks.createPartnerLoginToken,
    sendPartnerLoginEmail: mocks.sendPartnerLoginEmail,
    consumePartnerLoginToken: mocks.consumePartnerLoginToken,
    currentPartner: mocks.currentPartner,
}));

import { POST as login } from "./login/route";
import { POST as session } from "./session/route";
import { GET as dashboard } from "./dashboard/route";
import { POST as logout } from "./logout/route";

const request = (url: string, body?: unknown, jar: Record<string, string> = {}) =>
    Object.assign(
        new Request(`https://app.example.com${url}`, body === undefined ? {} : { method: "POST", body: JSON.stringify(body) }),
        { cookies: { get: (name: string) => (name in jar ? { name, value: jar[name]! } : undefined) } },
    ) as unknown as NextRequest;

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

beforeEach(() => {
    vi.clearAllMocks();
    process.env["NEXTAUTH_SECRET"] = "test-secret-for-partner-sessions";
    mocks.applyRateLimit.mockResolvedValue(null);
    mocks.referralsEnabled.mockResolvedValue(true);
    mocks.createPartnerLoginToken.mockResolvedValue("raw-token");
    mocks.sendPartnerLoginEmail.mockResolvedValue(undefined);
});

describe("POST /api/partner/login", () => {
    it.each([
        ["an approved partner", { id: "p1", name: "Agency", status: "approved" }, true, true],
        ["a suspended partner", { id: "p1", name: "Agency", status: "suspended" }, true, false],
        ["an unknown email", null, true, false],
        ["any email while the switch is off", { id: "p1", name: "Agency", status: "approved" }, false, false],
    ])("answers the same for %s", async (_name, partner, enabled, sends) => {
        mocks.referralsEnabled.mockResolvedValue(enabled);
        mockPrisma.partner.findUnique.mockResolvedValue(partner);
        const res = await login(request("/api/partner/login", { email: " Partner@Agency.com " }));
        await flush();
        expect(res.status).toBe(200);
        expect(await res.json()).toEqual({ success: true, message: "If that email belongs to a partner, a sign-in link is on its way." });
        if (enabled) expect(mockPrisma.partner.findUnique).toHaveBeenCalledWith(expect.objectContaining({ where: { email: "partner@agency.com" } }));
        if (sends) expect(mocks.sendPartnerLoginEmail).toHaveBeenCalledWith("partner@agency.com", "Agency", "raw-token");
        else expect(mocks.sendPartnerLoginEmail).not.toHaveBeenCalled();
    });

    it("still answers the same when the email fails to send", async () => {
        mockPrisma.partner.findUnique.mockResolvedValue({ id: "p1", name: "Agency", status: "approved" });
        mocks.sendPartnerLoginEmail.mockRejectedValue(new Error("smtp down"));
        const errors = vi.spyOn(console, "error").mockImplementation(() => undefined);
        const res = await login(request("/api/partner/login", { email: "partner@agency.com" }));
        await flush();
        expect(res.status).toBe(200);
        expect(errors).toHaveBeenCalled();
        expect(JSON.stringify(errors.mock.calls)).not.toContain("raw-token");
        errors.mockRestore();
    });

    it("needs an email", async () => {
        expect((await login(request("/api/partner/login", { email: "nope" }))).status).toBe(400);
    });

    it("returns the rate-limit response when limited", async () => {
        mocks.applyRateLimit.mockResolvedValue(new Response("slow down", { status: 429 }));
        expect((await login(request("/api/partner/login", { email: "partner@agency.com" }))).status).toBe(429);
    });
});

describe("POST /api/partner/session", () => {
    it("sets a 7-day partner session for a good link", async () => {
        mocks.consumePartnerLoginToken.mockResolvedValue("p1");
        const res = await session(request("/api/partner/session", { token: "raw-token" }));
        expect(res.status).toBe(200);
        expect(mocks.consumePartnerLoginToken).toHaveBeenCalledWith("raw-token");
        const cookie = res.headers.get("set-cookie") ?? "";
        expect(cookie).toMatch(/^cmf_partner_session=p1\./);
        expect(cookie).toContain("HttpOnly");
        expect(cookie).toContain(`Max-Age=${7 * 24 * 60 * 60}`);
    });

    it("refuses a bad link and sets nothing", async () => {
        mocks.consumePartnerLoginToken.mockResolvedValue(null);
        const res = await session(request("/api/partner/session", { token: "used" }));
        expect(res.status).toBe(401);
        expect(res.headers.get("set-cookie")).toBeNull();
    });
});

describe("GET /api/partner/dashboard", () => {
    it("is for signed-in partners only", async () => {
        mocks.currentPartner.mockResolvedValue(null);
        expect((await dashboard(request("/api/partner/dashboard"))).status).toBe(401);
        expect(mockPrisma.partnerLink.findMany).not.toHaveBeenCalled();
    });

    it("shows only the signed-in partner's links, as counts", async () => {
        mocks.currentPartner.mockResolvedValue({ id: "p1", name: "Agency", status: "approved" });
        mockPrisma.partnerLink.findMany.mockResolvedValue([
            { code: "abc123def456", label: "Newsletter", status: "active", createdAt: "2026-11-30", _count: { clicks: 4, referrals: 1 } },
        ]);
        const res = await dashboard(request("/api/partner/dashboard", undefined, { cmf_partner_session: "cookie" }));
        expect(mocks.currentPartner).toHaveBeenCalledWith("cookie");
        expect(mockPrisma.partnerLink.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { partnerId: "p1" } }));
        expect(await res.json()).toEqual({
            earnings: [],
            partner: { name: "Agency" },
            links: [{ code: "abc123def456", label: "Newsletter", status: "active", createdAt: "2026-11-30", clicks: 4, signups: 1 }],
        });
    });
});

describe("POST /api/partner/logout", () => {
    it("clears the partner session", async () => {
        expect((await logout()).headers.get("set-cookie")).toMatch(/^cmf_partner_session=;.*Max-Age=0/);
    });
});
