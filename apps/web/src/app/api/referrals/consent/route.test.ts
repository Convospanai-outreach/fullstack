import { beforeEach, describe, expect, it, vi } from "vitest";
import type { NextRequest } from "next/server";

vi.mock("@/lib/rateLimit", () => ({ applyRateLimit: vi.fn(async () => null), RATE_LIMITS: { PUBLIC: {} } }));

import { POST } from "./route";
import { signReferralToken } from "@/lib/referrals";

const DAY = 24 * 60 * 60 * 1000;

function answer(body: unknown, jar: Record<string, string> = {}, host = "app.example.com") {
    const req = Object.assign(
        new Request(`https://${host}/api/referrals/consent`, { method: "POST", body: JSON.stringify(body), headers: { host } }),
        { cookies: { get: (name: string) => (name in jar ? { name, value: jar[name]! } : undefined) } },
    ) as unknown as NextRequest;
    return POST(req);
}
const setCookies = (res: Response) => res.headers.get("set-cookie") ?? "";

let token: string;
beforeEach(() => {
    process.env["NEXTAUTH_SECRET"] = "test-secret-for-referral-tokens";
    token = signReferralToken("click-1", new Date(Date.now() + 30 * DAY))!;
});

describe("POST /api/referrals/consent", () => {
    it("on yes, records the choice on the shared domain and keeps the current link until it expires", async () => {
        const res = await answer({ remember: true }, { "cmf-ref": token });
        expect(res.status).toBe(200);
        const cookie = setCookies(res);
        expect(cookie).toMatch(/cmf_ref_consent=granted;[^,]*Domain=example\.com/);
        expect(cookie).not.toMatch(/cmf_ref_consent=granted;[^,]*HttpOnly/);
        const maxAge = Number(/cmf-ref-kept=[^;]+;[^,]*Max-Age=(\d+)/.exec(cookie)?.[1]);
        expect(maxAge).toBeGreaterThan(29 * 24 * 60 * 60);
        expect(maxAge).toBeLessThanOrEqual(30 * 24 * 60 * 60);
    });

    it("on no, records the choice and removes any kept link", async () => {
        const cookie = setCookies(await answer({ remember: false }, { "cmf-ref": token }));
        expect(cookie).toContain("cmf_ref_consent=denied");
        expect(cookie).toMatch(/cmf-ref-kept=;[^,]*Max-Age=0/);
    });

    it("keeps nothing for a tampered link", async () => {
        const cookie = setCookies(await answer({ remember: true }, { "cmf-ref": `${token}x` }));
        expect(cookie).toContain("cmf_ref_consent=granted");
        expect(cookie).not.toContain("cmf-ref-kept");
    });

    it("sets no domain on localhost", async () => {
        expect(setCookies(await answer({ remember: true }, {}, "localhost:3000"))).not.toContain("Domain=");
    });

    it("needs a yes or no", async () => {
        expect((await answer({ remember: "maybe" })).status).toBe(400);
    });
});
