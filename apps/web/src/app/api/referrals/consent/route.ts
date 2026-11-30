import { NextRequest, NextResponse } from "next/server";
import { applyRateLimit, RATE_LIMITS } from "@/lib/rateLimit";
import {
    sharedCookieDomain,
    verifyReferralToken,
    REFERRAL_CONSENT_COOKIE,
    REFERRAL_CONSENT_MAX_AGE,
    REFERRAL_COOKIE,
    REFERRAL_KEPT_COOKIE,
} from "@/lib/referrals";
import { serializeCookie } from "@/lib/superadmin/cookieHeader";

// The visitor's answer to "keep which partner sent me for up to 60 days". Separate from analytics
// consent. Yes keeps this browser's current partner link; no removes any kept one.
export async function POST(req: NextRequest) {
    const limited = await applyRateLimit(req, RATE_LIMITS.PUBLIC, "referral-consent");
    if (limited) return limited;

    const body = (await req.json().catch(() => null)) as { remember?: unknown } | null;
    if (typeof body?.remember !== "boolean") {
        return NextResponse.json({ error: "remember (true or false) is required" }, { status: 400 });
    }

    const secure = process.env.NODE_ENV === "production";
    const response = NextResponse.json({ success: true });
    response.headers.append("Set-Cookie", serializeCookie(REFERRAL_CONSENT_COOKIE, body.remember ? "granted" : "denied", {
        secure,
        sameSite: "lax",
        path: "/",
        maxAge: REFERRAL_CONSENT_MAX_AGE,
        domain: sharedCookieDomain(req.headers.get("host")),
    }));

    const token = req.cookies.get(REFERRAL_COOKIE)?.value;
    const expiresAt = body.remember ? verifyReferralToken(token)?.expiresAt : undefined;
    if (token && expiresAt) {
        const maxAge = Math.floor((expiresAt.getTime() - Date.now()) / 1000);
        response.headers.append("Set-Cookie", serializeCookie(REFERRAL_KEPT_COOKIE, token, { httpOnly: true, secure, sameSite: "lax", path: "/", maxAge }));
    } else if (!body.remember) {
        response.headers.append("Set-Cookie", serializeCookie(REFERRAL_KEPT_COOKIE, "", { httpOnly: true, secure, sameSite: "lax", path: "/", maxAge: 0 }));
    }
    return response;
}
