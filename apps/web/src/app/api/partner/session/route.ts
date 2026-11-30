import { NextRequest, NextResponse } from "next/server";
import { applyRateLimit, RATE_LIMITS } from "@/lib/rateLimit";
import { consumePartnerLoginToken, signPartnerSession, PARTNER_SESSION_COOKIE, PARTNER_SESSION_MAX_AGE } from "@/lib/partnerPortal";
import { serializeCookie } from "@/lib/superadmin/cookieHeader";

// Turns a sign-in link into a partner session. A POST from the sign-in page, not the link itself,
// so an email scanner opening the link does not use it up.
export async function POST(req: NextRequest) {
    const limited = await applyRateLimit(req, RATE_LIMITS.AUTH, "partner-session");
    if (limited) return limited;

    const body = (await req.json().catch(() => null)) as { token?: unknown } | null;
    const partnerId = await consumePartnerLoginToken(typeof body?.token === "string" ? body.token : null);
    const session = partnerId ? signPartnerSession(partnerId) : null;
    if (!session) {
        return NextResponse.json({ error: "This sign-in link is invalid, expired or already used. Ask for a new one." }, { status: 401 });
    }

    const response = NextResponse.json({ success: true });
    response.headers.append("Set-Cookie", serializeCookie(PARTNER_SESSION_COOKIE, session, {
        httpOnly: true,
        secure: process.env.NODE_ENV === "production",
        sameSite: "lax",
        path: "/",
        maxAge: PARTNER_SESSION_MAX_AGE,
    }));
    return response;
}
