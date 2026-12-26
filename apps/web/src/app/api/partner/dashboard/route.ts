import { NextRequest, NextResponse } from "next/server";
import { currentPartner, PARTNER_SESSION_COOKIE } from "@/lib/partnerPortal";
import { summarize, syncPartnerCommissions } from "@/lib/partnerCommissions";

// The signed-in partner's own links, with clicks and new workspaces per link, and their commission per currency. Totals
// only: which workspaces or invoices they came from is not shown.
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

    // Bring this partner's ledger up to date first; if that fails, still show the last known balances.
    await syncPartnerCommissions(prisma, new Date(), partner.id).catch((error: unknown) =>
        console.error("[partners] commission sync failed", error instanceof Error ? error.message : error),
    );
    const rows = await prisma.partnerCommission.findMany({
        where: { partnerId: partner.id },
        select: { partnerId: true, currency: true, amount: true, status: true, payableAt: true },
    });

    return NextResponse.json({
        earnings: summarize(rows, new Date()).map(({ currency, onHold, payable, paid }) => ({ currency, onHold, payable, paid })),
        partner: { name: partner.name },
        links: links.map(({ _count, ...link }) => ({ ...link, clicks: _count.clicks, signups: _count.referrals })),
    });
}
