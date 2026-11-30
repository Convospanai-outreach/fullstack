import { NextRequest, NextResponse } from "next/server";
import { applyRateLimit, RATE_LIMITS } from "@/lib/rateLimit";
import {
    liveReferralClickId,
    recordReferralClick,
    referralsEnabled,
    referralTokenFromCookies,
    verifyReferralToken,
    REFERRAL_CONSENT_COOKIE,
    REFERRAL_COOKIE,
    REFERRAL_KEPT_COOKIE,
} from "@/lib/referrals";
import { serializeCookie } from "@/lib/superadmin/cookieHeader";

// A partner's referral link. Always ends on the sign-up page, whatever the code, so the link does
// not reveal whether a code exists. The first partner link a visitor uses is the one kept, while it
// can still credit someone (a revoked, suspended or already credited one is replaced). The
// token lasts until the browser closes, and for up to 60 days only if the visitor has agreed;
// a visitor who hasn't answered yet is asked on the sign-up page.
export async function GET(req: NextRequest, { params }: { params: Promise<{ code: string }> }) {
    const limited = await applyRateLimit(req, RATE_LIMITS.PUBLIC, "referral-click");
    if (limited) return limited;

    const cookies: string[] = [];
    let target = "/signup";
    try {
        if (await referralsEnabled()) {
            const { code } = await params;
            const token = await recordReferralClick(code);
            const existing = referralTokenFromCookies((name) => req.cookies.get(name)?.value);
            if (token && !(existing && (await liveReferralClickId(existing)))) {
                const secure = process.env.NODE_ENV === "production";
                cookies.push(serializeCookie(REFERRAL_COOKIE, token, { httpOnly: true, secure, sameSite: "lax", path: "/" }));
                const consent = req.cookies.get(REFERRAL_CONSENT_COOKIE)?.value;
                const expiresAt = verifyReferralToken(token)?.expiresAt;
                if (consent === "granted" && expiresAt) {
                    const maxAge = Math.floor((expiresAt.getTime() - Date.now()) / 1000);
                    cookies.push(serializeCookie(REFERRAL_KEPT_COOKIE, token, { httpOnly: true, secure, sameSite: "lax", path: "/", maxAge }));
                } else if (consent !== "denied") {
                    target = "/signup?partner=1";
                }
            }
        }
    } catch (error) {
        console.error("referral click failed", error);
    }
    const response = NextResponse.redirect(new URL(target, req.url));
    for (const cookie of cookies) response.headers.append("Set-Cookie", cookie);
    return response;
}
