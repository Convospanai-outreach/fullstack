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
vi.mock("@/lib/referrals", async (importOriginal) => ({
    ...(await importOriginal<typeof import("@/lib/referrals")>()),
    referralsEnabled: mocks.referralsEnabled,
    recordReferralClick: mocks.recordReferralClick,
    readReferralToken: mocks.readReferralToken,
}));

import { GET } from "./route";
import { signReferralToken } from "@/lib/referrals";

const DAY = 24 * 60 * 60 * 1000;

const call = (jar: Record<string, string> = {}) => {
    const req = Object.assign(new Request("https://app.example.com/r/abcdef123456"), {
        cookies: { get: (name: string) => (name in jar ? { name, value: jar[name]! } : undefined) },
    }) as unknown as NextRequest;
    return GET(req, { params: Promise.resolve({ code: "abcdef123456" }) });
};
const setCookies = (res: Response) => res.headers.get("set-cookie") ?? "";

let token: string;
beforeEach(() => {
    vi.clearAllMocks();
    process.env["NEXTAUTH_SECRET"] = "test-secret-for-referral-tokens";
    token = signReferralToken("click-1", new Date(Date.now() + 60 * DAY))!;
    mocks.applyRateLimit.mockResolvedValue(null);
    mocks.referralsEnabled.mockResolvedValue(true);
    mocks.recordReferralClick.mockResolvedValue(token);
    mocks.readReferralToken.mockReturnValue(null);
});

describe("GET /r/[code]", () => {
    it("sets a session cookie and asks about keeping it when the visitor hasn't answered", async () => {
        const res = await call();
        expect(res.status).toBe(307);
        expect(res.headers.get("location")).toBe("https://app.example.com/signup?partner=1");
        const cookie = setCookies(res);
        expect(cookie).toContain(`cmf-ref=${encodeURIComponent(token)}`);
        expect(cookie).toContain("HttpOnly");
        expect(cookie).toContain("SameSite=Lax");
        expect(cookie).not.toMatch(/Max-Age|Expires/i);
        expect(cookie).not.toContain("cmf-ref-kept");
    });

    it("also keeps the link for up to 60 days when the visitor already agreed", async () => {
        const res = await call({ cmf_ref_consent: "granted" });
        expect(res.headers.get("location")).toBe("https://app.example.com/signup");
        const cookie = setCookies(res);
        expect(cookie).toContain("cmf-ref-kept=");
        const maxAge = Number(/cmf-ref-kept=[^;]+;[^,]*Max-Age=(\d+)/.exec(cookie)?.[1]);
        expect(maxAge).toBeGreaterThan(59 * 24 * 60 * 60);
        expect(maxAge).toBeLessThanOrEqual(60 * 24 * 60 * 60);
    });

    it("keeps nothing past the session when the visitor said no, and doesn't ask again", async () => {
        const res = await call({ cmf_ref_consent: "denied" });
        expect(res.headers.get("location")).toBe("https://app.example.com/signup");
        expect(setCookies(res)).not.toContain("cmf-ref-kept");
        expect(setCookies(res)).toContain("cmf-ref=");
    });

    it("keeps the first partner's link when the browser already has one", async () => {
        mocks.readReferralToken.mockReturnValue("click-0");
        const res = await call({ cmf_ref_consent: "granted", "cmf-ref-kept": "earlier-token" });
        expect(mocks.readReferralToken).toHaveBeenCalledWith("earlier-token");
        expect(mocks.recordReferralClick).toHaveBeenCalled();
        expect(res.headers.get("set-cookie")).toBeNull();
    });

    it("ignores a kept link once the visitor has withdrawn", async () => {
        await call({ cmf_ref_consent: "denied", "cmf-ref-kept": "earlier-token" });
        expect(mocks.readReferralToken).toHaveBeenCalledWith(undefined);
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
