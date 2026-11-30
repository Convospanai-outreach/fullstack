import { NextRequest, NextResponse } from "next/server";
import { currentPartner, PARTNER_SESSION_COOKIE } from "@/lib/partnerPortal";

// The signed-in partner's own links, with clicks and new workspaces per link. Counts only.
export async function GET(req: NextRequest) {
    const partner = await currentPartner(req.cookies.get(PARTNER_SESSION_COOKIE)?.value);
    if (!partner) return NextResponse.json({ error: "Not signed in" }, { status: 401 });

    const { prisma } = await import("@/lib/db");
    const links = await prisma.partnerLink.findMany({
        where: { partnerId: partner.id },
        orderBy: { createdAt: "desc" },
        select: {
            code: true,
            label: true,
            status: true,
            createdAt: true,
            _count: { select: { clicks: true, referrals: true } },
        },
    });

    return NextResponse.json({
        partner: { name: partner.name },
        links: links.map(({ _count, ...link }) => ({ ...link, clicks: _count.clicks, signups: _count.referrals })),
    });
}
