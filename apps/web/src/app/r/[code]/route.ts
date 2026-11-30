import { NextRequest, NextResponse } from "next/server";
import { applyRateLimit, RATE_LIMITS } from "@/lib/rateLimit";
import { recordReferralClick, readReferralToken, referralsEnabled, REFERRAL_COOKIE } from "@/lib/referrals";
import { serializeCookie } from "@/lib/superadmin/cookieHeader";

// A partner's referral link. Always ends on the sign-up page, whatever the code, so the link does
// not reveal whether a code exists. The first partner link a visitor uses is the one kept; the
// cookie lasts until the browser closes.
export async function GET(req: NextRequest, { params }: { params: Promise<{ code: string }> }) {
    const limited = await applyRateLimit(req, RATE_LIMITS.PUBLIC, "referral-click");
    if (limited) return limited;

    const response = NextResponse.redirect(new URL("/signup", req.url));
    try {
        if (!(await referralsEnabled())) return response;
        const { code } = await params;
        const token = await recordReferralClick(code);
        if (token && !readReferralToken(req.cookies.get(REFERRAL_COOKIE)?.value)) {
            // No Max-Age: a session cookie, gone when the browser closes.
            response.headers.append("Set-Cookie", serializeCookie(REFERRAL_COOKIE, token, {
                httpOnly: true,
                secure: process.env.NODE_ENV === "production",
                sameSite: "lax",
                path: "/",
            }));
        }
    } catch (error) {
        console.error("referral click failed", error);
    }
    return response;
}
