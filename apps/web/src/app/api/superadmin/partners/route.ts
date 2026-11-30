import { randomBytes } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { auditSuperAdmin, getSuperAdminActor } from "@/lib/superadmin/actor";
import { REFERRAL_SWITCH } from "@/lib/referrals";
import { recordPartnerPayout, refundProblem, summarize, syncPartnerCommissions } from "@/lib/partnerCommissions";

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PARTNER_STATUSES = ["approved", "suspended"] as const;

// Partners and their referral links, with clicks and credited new workspaces per link, and each
// partner's commission balance per currency. Counts only: which workspaces were referred is not shown here.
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

    // Bring the ledger up to date first; if that fails, still show the partners and the last known balances.
    await syncPartnerCommissions(prisma).catch((error: unknown) =>
        console.error("[partners] commission sync failed", error instanceof Error ? error.message : error),
    );
    const now = new Date();
    const balances = summarize(
        await prisma.partnerCommission.findMany({ select: { partnerId: true, currency: true, amount: true, status: true, payableAt: true } }),
        now,
    );

    return NextResponse.json({
        enabled: flag?.isEnabled === true,
        partners: partners.map((partner) => ({
            ...partner,
            links: partner.links.map(({ _count, ...link }) => ({ ...link, clicks: _count.clicks, signups: _count.referrals })),
            balances: balances.filter((b) => b.partnerId === partner.id).map(({ partnerId: _partnerId, ...b }) => b),
        })),
    });
}

type Action =
    | { action: "addPartner"; name: string; email: string }
    | { action: "addLink"; partnerId: string; label: string | null }
    | { action: "revokeLink"; linkId: string }
    | { action: "setPartnerStatus"; partnerId: string; status: (typeof PARTNER_STATUSES)[number] }
    | { action: "recordRefund"; invoiceNumber: string; refundedAmount: number }
    | { action: "recordDispute"; invoiceNumber: string }
    | { action: "recordPayout"; partnerId: string; currency: string; reference: string | null };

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
        case "recordRefund": {
            // The invoice's total refunded so far, in the currency's smallest unit.
            const invoiceNumber = text("invoiceNumber", 100);
            const refundedAmount = body["refundedAmount"];
            return invoiceNumber && typeof refundedAmount === "number" && Number.isSafeInteger(refundedAmount) && refundedAmount > 0
                ? { action: "recordRefund", invoiceNumber, refundedAmount }
                : null;
        }
        case "recordDispute": {
            const invoiceNumber = text("invoiceNumber", 100);
            return invoiceNumber ? { action: "recordDispute", invoiceNumber } : null;
        }
        case "recordPayout": {
            const partnerId = text("partnerId", 64);
            const currency = text("currency", 8)?.toUpperCase() ?? null;
            return partnerId && currency ? { action: "recordPayout", partnerId, currency, reference: text("reference", 200) } : null;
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
            case "recordRefund": {
                const invoice = await prisma.invoice.findUnique({
                    where: { invoiceNumber: input.invoiceNumber },
                    select: { id: true, amount: true, refundedAmount: true },
                });
                if (!invoice) return NextResponse.json({ error: "Invoice not found" }, { status: 404 });
                const problem = refundProblem(invoice, input.refundedAmount);
                if (problem) return NextResponse.json({ error: problem }, { status: 400 });
                // Only if the total hasn't gone up meanwhile, so a stale lower total never overwrites a higher one.
                const { count } = await prisma.invoice.updateMany({
                    where: { id: invoice.id, OR: [{ refundedAmount: null }, { refundedAmount: { lte: input.refundedAmount } }] },
                    data: {
                        refundedAmount: input.refundedAmount,
                        refundedAt: new Date(),
                        ...(input.refundedAmount === invoice.amount ? { status: "refunded" } : {}),
                    },
                });
                if (count === 0) return NextResponse.json({ error: "The refund total changed meanwhile; reload and try again." }, { status: 409 });
                await syncPartnerCommissions(prisma);
                break;
            }
            case "recordDispute": {
                const { count } = await prisma.invoice.updateMany({
                    where: { invoiceNumber: input.invoiceNumber, disputedAt: null },
                    data: { disputedAt: new Date() },
                });
                if (count === 0) {
                    const exists = await prisma.invoice.findUnique({ where: { invoiceNumber: input.invoiceNumber }, select: { id: true } });
                    if (!exists) return NextResponse.json({ error: "Invoice not found" }, { status: 404 });
                }
                await syncPartnerCommissions(prisma);
                break;
            }
            case "recordPayout": {
                await syncPartnerCommissions(prisma);
                const result = await recordPartnerPayout(prisma, {
                    partnerId: input.partnerId,
                    currency: input.currency,
                    reference: input.reference,
                    createdBy: actor.id,
                });
                if (!result.ok) return NextResponse.json({ error: result.error }, { status: 409 });
                return NextResponse.json({ success: true, payoutId: result.payoutId, amount: result.amount });
            }
        }
    } catch (error) {
        const code = (error as { code?: string }).code;
        if (code === "P2002") return NextResponse.json({ error: "A partner with this email already exists" }, { status: 409 });
        if (code === "P2003" || code === "P2025") return NextResponse.json({ error: "Partner not found" }, { status: 404 });
        throw error;
    }
    return NextResponse.json({ success: true });
}
