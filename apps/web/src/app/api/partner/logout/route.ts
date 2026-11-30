import { NextResponse } from "next/server";
import { PARTNER_SESSION_COOKIE } from "@/lib/partnerPortal";
import { serializeCookie } from "@/lib/superadmin/cookieHeader";

export async function POST() {
    const response = NextResponse.json({ success: true });
    response.headers.append("Set-Cookie", serializeCookie(PARTNER_SESSION_COOKIE, "", {
        httpOnly: true,
        secure: process.env.NODE_ENV === "production",
        sameSite: "lax",
        path: "/",
        maxAge: 0,
    }));
    return response;
}
