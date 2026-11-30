import { randomBytes } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { auditSuperAdmin, getSuperAdminActor } from "@/lib/superadmin/actor";
import { REFERRAL_SWITCH } from "@/lib/referrals";

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PARTNER_STATUSES = ["approved", "suspended"] as const;

// Partners and their referral links, with clicks and credited new workspaces per link.
// Counts only: which workspaces were referred is not shown here.
export async function GET(req: NextRequest) {
    const actor = await getSuperAdminActor();
    if (!actor) return NextResponse.json({ error: "Not authenticated" }, { status: 401 });

    const { prisma } = await import("@/lib/db");
    const [partners, flag] = await Promise.all([
        prisma.partner.findMany({
            orderBy: { createdAt: "desc" },
            select: {
                id: true,
                name: true,
                email: true,
                status: true,
                createdAt: true,
                links: {
                    orderBy: { createdAt: "desc" },
                    select: {
                        id: true,
                        code: true,
                        label: true,
                        status: true,
                        createdAt: true,
                        _count: { select: { clicks: true, referrals: true } },
                    },
                },
            },
        }),
        prisma.featureFlag.findUnique({ where: { key: REFERRAL_SWITCH }, select: { isEnabled: true } }),
    ]);

    await auditSuperAdmin(actor, "VIEW_PARTNERS", req, {});

    return NextResponse.json({
        enabled: flag?.isEnabled === true,
        partners: partners.map((partner) => ({
            ...partner,
            links: partner.links.map(({ _count, ...link }) => ({ ...link, clicks: _count.clicks, signups: _count.referrals })),
        })),
    });
}

type Action =
    | { action: "addPartner"; name: string; email: string }
    | { action: "addLink"; partnerId: string; label: string | null }
    | { action: "revokeLink"; linkId: string }
    | { action: "setPartnerStatus"; partnerId: string; status: (typeof PARTNER_STATUSES)[number] };

function parseAction(body: Record<string, unknown>): Action | null {
    const text = (key: string, max: number) => {
        const value = body[key];
        return typeof value === "string" && value.trim() && value.trim().length <= max ? value.trim() : null;
    };
    switch (body["action"]) {
        case "addPartner": {
            const name = text("name", 100);
            const email = text("email", 254)?.toLowerCase() ?? null;
            return name && email && EMAIL_PATTERN.test(email) ? { action: "addPartner", name, email } : null;
        }
        case "addLink": {
            const partnerId = text("partnerId", 64);
            return partnerId ? { action: "addLink", partnerId, label: text("label", 80) } : null;
        }
        case "revokeLink": {
            const linkId = text("linkId", 64);
            return linkId ? { action: "revokeLink", linkId } : null;
        }
        case "setPartnerStatus": {
            const partnerId = text("partnerId", 64);
            const status = body["status"];
            return partnerId && (PARTNER_STATUSES as readonly unknown[]).includes(status)
                ? { action: "setPartnerStatus", partnerId, status: status as (typeof PARTNER_STATUSES)[number] }
                : null;
        }
        default:
            return null;
    }
}

export async function POST(req: NextRequest) {
    const actor = await getSuperAdminActor();
    if (!actor) return NextResponse.json({ error: "Not authenticated" }, { status: 401 });

    const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
    const input = body ? parseAction(body) : null;
    if (!input) return NextResponse.json({ error: "Invalid request" }, { status: 400 });

    // Recorded first: if the record cannot be written, nothing changes.
    try {
        await auditSuperAdmin(actor, `PARTNER_${input.action.toUpperCase()}`, req, { ...input });
    } catch {
        return NextResponse.json({ error: "Could not record the change" }, { status: 500 });
    }

    const { prisma } = await import("@/lib/db");
    try {
        switch (input.action) {
            case "addPartner":
                await prisma.partner.create({ data: { name: input.name, email: input.email, createdBy: actor.id } });
                break;
            case "addLink":
                await prisma.partnerLink.create({
                    data: { partnerId: input.partnerId, label: input.label, code: randomBytes(8).toString("hex") },
                });
                break;
            case "revokeLink":
                await prisma.partnerLink.updateMany({
                    where: { id: input.linkId, status: "active" },
                    data: { status: "revoked", revokedAt: new Date() },
                });
                break;
            case "setPartnerStatus":
                await prisma.partner.update({ where: { id: input.partnerId }, data: { status: input.status } });
                break;
        }
    } catch (error) {
        const code = (error as { code?: string }).code;
        if (code === "P2002") return NextResponse.json({ error: "A partner with this email already exists" }, { status: 409 });
        if (code === "P2003" || code === "P2025") return NextResponse.json({ error: "Partner not found" }, { status: 404 });
        throw error;
    }
    return NextResponse.json({ success: true });
}
