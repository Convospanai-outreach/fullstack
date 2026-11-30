import { beforeEach, describe, expect, it, vi } from "vitest";
import type { NextRequest } from "next/server";

const { mocks } = vi.hoisted(() => ({
    mocks: {
        applyRateLimit: vi.fn(),
        referralsEnabled: vi.fn(),
        recordReferralClick: vi.fn(),
        readReferralToken: vi.fn(),
    },
}));
vi.mock("@/lib/rateLimit", () => ({ applyRateLimit: mocks.applyRateLimit, RATE_LIMITS: { PUBLIC: {} } }));
vi.mock("@/lib/referrals", () => ({
    REFERRAL_COOKIE: "cmf-ref",
    referralsEnabled: mocks.referralsEnabled,
    recordReferralClick: mocks.recordReferralClick,
    readReferralToken: mocks.readReferralToken,
}));

import { GET } from "./route";

const call = (cookie?: string) => {
    const req = Object.assign(new Request("https://app.example.com/r/abcdef123456"), {
        cookies: { get: (name: string) => (name === "cmf-ref" && cookie ? { name, value: cookie } : undefined) },
    }) as unknown as NextRequest;
    return GET(req, { params: Promise.resolve({ code: "abcdef123456" }) });
};

beforeEach(() => {
    vi.clearAllMocks();
    mocks.applyRateLimit.mockResolvedValue(null);
    mocks.referralsEnabled.mockResolvedValue(true);
    mocks.recordReferralClick.mockResolvedValue("token-1");
    mocks.readReferralToken.mockReturnValue(null);
});

describe("GET /r/[code]", () => {
    it("sets a session cookie and goes to sign-up", async () => {
        const res = await call();
        expect(res.status).toBe(307);
        expect(res.headers.get("location")).toBe("https://app.example.com/signup");
        const cookie = res.headers.get("set-cookie") ?? "";
        expect(cookie).toContain("cmf-ref=token-1");
        expect(cookie).toContain("HttpOnly");
        expect(cookie).toContain("SameSite=Lax");
        expect(cookie).not.toMatch(/Max-Age|Expires/i);
    });

    it("keeps the first partner's link when the browser already has one", async () => {
        mocks.readReferralToken.mockReturnValue("click-0");
        const res = await call("earlier-token");
        expect(mocks.readReferralToken).toHaveBeenCalledWith("earlier-token");
        expect(mocks.recordReferralClick).toHaveBeenCalled();
        expect(res.headers.get("set-cookie")).toBeNull();
    });

    it("records nothing while the switch is off", async () => {
        mocks.referralsEnabled.mockResolvedValue(false);
        const res = await call();
        expect(mocks.recordReferralClick).not.toHaveBeenCalled();
        expect(res.headers.get("location")).toBe("https://app.example.com/signup");
        expect(res.headers.get("set-cookie")).toBeNull();
    });

    it("still goes to sign-up for an unknown code", async () => {
        mocks.recordReferralClick.mockResolvedValue(null);
        const res = await call();
        expect(res.headers.get("location")).toBe("https://app.example.com/signup");
        expect(res.headers.get("set-cookie")).toBeNull();
    });

    it("returns the rate-limit response when limited", async () => {
        mocks.applyRateLimit.mockResolvedValue(new Response("slow down", { status: 429 }));
        const res = await call();
        expect(res.status).toBe(429);
        expect(mocks.recordReferralClick).not.toHaveBeenCalled();
    });
});
