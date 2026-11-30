import { NextRequest, NextResponse } from "next/server";
import { applyRateLimit, RATE_LIMITS } from "@/lib/rateLimit";
import { referralsEnabled } from "@/lib/referrals";
import { createPartnerLoginToken, sendPartnerLoginEmail } from "@/lib/partnerPortal";

const SENT = { success: true, message: "If that email belongs to a partner, a sign-in link is on its way." };

// Asks for a partner sign-in link. The answer is the same whether or not the email belongs to an
// approved partner, and the email is sent without waiting for it.
export async function POST(req: NextRequest) {
    const limited = await applyRateLimit(req, RATE_LIMITS.AUTH, "partner-login");
    if (limited) return limited;

    const body = (await req.json().catch(() => null)) as { email?: unknown } | null;
    const email = typeof body?.email === "string" ? body.email.trim().toLowerCase().slice(0, 254) : "";
    if (!email.includes("@")) return NextResponse.json({ error: "Enter your email address" }, { status: 400 });

    try {
        if (await referralsEnabled()) {
            const { prisma } = await import("@/lib/db");
            const partner = await prisma.partner.findUnique({ where: { email }, select: { id: true, name: true, status: true } });
            if (partner?.status === "approved") {
                void createPartnerLoginToken(partner.id)
                    .then((token) => sendPartnerLoginEmail(email, partner.name, token))
                    .catch((error) => console.error("partner sign-in email failed", error instanceof Error ? error.message : error));
            }
        }
    } catch (error) {
        console.error("partner sign-in request failed", error instanceof Error ? error.message : error);
    }
    return NextResponse.json(SENT);
}
