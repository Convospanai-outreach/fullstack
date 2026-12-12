import { NextRequest, NextResponse } from "next/server";
import { authorizeApiKey } from "@/lib/apiAuth";
import { prisma } from "@/lib/db";
import { linkedInForStorage } from "@/lib/crm/linkedin";
import { deleteLeads, LeadDeleteBlockedError } from "@/lib/crm/deleteLeads";
import { internalErrorMessage } from "@/lib/internalError";
import { rescoreIcpLeads } from "@/modules/icp-builder/service/icpFit";

// Same allowlist as routes/leads/[id]/route.ts - system-managed fields
// (pipelineState, intentScore, leadScore, isEnriched, wonAt/lostAt,
// campaignId, etc.) must not be settable via a direct PATCH body.
const ALLOWED_PATCH_FIELDS = new Set([
    "fullName", "email", "phone", "linkedIn",
    "company", "jobTitle", "location",
    "status", "tags", "crmId", "value",
    "consentObtained",
    "whatsappConsent", "whatsappConsentAt", "whatsappConsentBy", "whatsappNumber",
    "preferredMeetingType", "meetingLocation",
]);

export async function GET(
    req: NextRequest,
    { params }: { params: Promise<{ id: string }> }
) {
    const { id } = await params;
    const authResult = await authorizeApiKey(req, "leads:read");
    if (!authResult.ok) return authResult.response;
    const auth = authResult.context;

    const rateLimit = await import("@/lib/apiRateLimit").then(m => m.checkApiRateLimit(auth.teamId));
    if (!rateLimit.success) {
        return (await import("@/lib/apiRateLimit")).rateLimitResponse(rateLimit.resetIn!);
    }

    const lead = await prisma.lead.findUnique({
        where: { id, teamId: auth.teamId },
        include: {
            emails: {
                take: 5,
                orderBy: { createdAt: 'desc' }
            }
        }
    });

    if (!lead) {
        return NextResponse.json({ error: "Lead not found" }, { status: 404 });
    }

    return NextResponse.json(lead);
}

export async function PATCH(
    req: NextRequest,
    { params }: { params: Promise<{ id: string }> }
) {
    const { id } = await params;
    const authResult = await authorizeApiKey(req, "leads:write");
    if (!authResult.ok) return authResult.response;
    const auth = authResult.context;

    const rateLimit = await import("@/lib/apiRateLimit").then(m => m.checkApiRateLimit(auth.teamId));
    if (!rateLimit.success) {
        return (await import("@/lib/apiRateLimit")).rateLimitResponse(rateLimit.resetIn!);
    }

    try {
        const body = await req.json();

        const data: Record<string, any> = {};
        for (const [key, val] of Object.entries(body ?? {})) {
            if (ALLOWED_PATCH_FIELDS.has(key)) {
                data[key] = val;
            }
        }

        if (typeof data.linkedIn === "string") data.linkedIn = linkedInForStorage(data.linkedIn);

        const lead = await prisma.lead.update({
            where: { id, teamId: auth.teamId },
            data
        });

        // The stored score follows an edit to what it is made from.
        // The edit is already saved, so a rescore failure is logged, not returned.
        let saved = lead;
        if (("jobTitle" in data || "location" in data) && lead.campaignId) {
            try {
                const campaign = await prisma.campaign.findFirst({ where: { id: lead.campaignId, teamId: auth.teamId }, select: { icpId: true } });
                if (campaign?.icpId) {
                    await rescoreIcpLeads(auth.teamId, campaign.icpId, [id]);
                    saved = (await prisma.lead.findFirst({ where: { id, teamId: auth.teamId } })) ?? lead;
                }
            } catch (error) {
                console.error("[ICP] re-scoring after an API edit failed:", error);
            }
        }

        return NextResponse.json(saved);
    } catch (error: any) {
        return NextResponse.json({ error: error.message }, { status: 400 });
    }
}

export async function DELETE(
    req: NextRequest,
    { params }: { params: Promise<{ id: string }> }
) {
    const { id } = await params;
    const authResult = await authorizeApiKey(req, "leads:write");
    if (!authResult.ok) return authResult.response;
    const auth = authResult.context;

    const rateLimit = await import("@/lib/apiRateLimit").then(m => m.checkApiRateLimit(auth.teamId));
    if (!rateLimit.success) {
        return (await import("@/lib/apiRateLimit")).rateLimitResponse(rateLimit.resetIn!);
    }

    try {
        const deleted = await deleteLeads(auth.teamId, [id]);
        if (deleted.count === 0) {
            return NextResponse.json({ error: "Lead not found" }, { status: 404 });
        }

        return NextResponse.json({ success: true });
    } catch (error: any) {
        if (error instanceof LeadDeleteBlockedError) {
            return NextResponse.json({ error: error.message }, { status: 409 });
        }
        // Anything else is a server failure: let the client retry, and keep the database message in our logs.
        return NextResponse.json({ error: internalErrorMessage(error) }, { status: 500 });
    }
}
