import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { getCurrentContext } from "@/lib/auth";
import { APIError, handleAPIError } from "@/lib/apiResponse";
import { authorizeRole, TeamRole } from "@/lib/permissions";
import { recordLeadDataSources } from "@/lib/crm/leadDataSource";
import { getInstagramSourceForLead } from "@/modules/creator-funnel/leadSource";
import { tryNormalizeDomain } from "@/lib/crm/domain";
import { linkedInForStorage } from "@/lib/crm/linkedin";
import { consentChannels } from "@/modules/governance/consentChannels";
import { recordCaptureConsent } from "@/modules/governance/captureConsent";
import { parseBody } from "@/lib/validation/parseBody";
import { z } from "zod";
import { leadFitView, rescoreIcpLeads } from "@/modules/icp-builder/service/icpFit";

// Value types for the PATCH allowlist below, matching the Lead columns. Unknown
// keys are stripped (they were already ignored by the allowlist); wrong types
// used to reach Prisma and come back as a 500.
const optionalText = z.string().max(2000).nullish();
const patchLeadSchema = z.object({
    fullName: optionalText,
    email: optionalText,
    phone: optionalText,
    linkedIn: optionalText,
    company: optionalText,
    domain: optionalText,
    jobTitle: optionalText,
    location: optionalText,
    status: z.string().min(1).max(64).optional(),
    tags: z.array(z.string().max(200)).optional(),
    crmId: optionalText,
    value: z.number().nullish(),
    consentObtained: z.boolean().optional(),
    whatsappConsent: z.boolean().optional(),
    whatsappConsentAt: z.iso.datetime({ offset: true }).nullish(),
    whatsappConsentBy: optionalText,
    whatsappNumber: optionalText,
    preferredMeetingType: optionalText,
    meetingLocation: optionalText,
});

async function requireLeadContext(id: string, requiredRole: TeamRole) {
    const { teamId, userId } = await getCurrentContext();
    if (!teamId || !userId) {
        throw new APIError("Unauthorized", 401, "UNAUTHORIZED");
    }

    await authorizeRole(userId, teamId, requiredRole);

    const lead = await prisma.lead.findFirst({
        where: { id, teamId },
        include: {
            campaign: true,
            channelStatuses: true,
            leadActivities: { orderBy: { createdAt: "desc" }, take: 50 },
        },
    });

    if (!lead) {
        throw new APIError("Lead not found", 404, "NOT_FOUND");
    }

    return { lead, teamId, userId };
}

// Consent per channel for the lead page (read-only); the raw ledger rows stay on the server.
async function loadConsentChannels(leadId: string) {
    const ledger = await prisma.consentLedger.findMany({
        where: { leadId },
        select: { channel: true, status: true, purpose: true, grantedAt: true },
    });
    return consentChannels(ledger);
}

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
    try {
        const { id } = await params;
        const { lead, teamId } = await requireLeadContext(id, TeamRole.MEMBER);
        const instagramSource = await getInstagramSourceForLead(teamId, lead.id);
        const icp = lead.campaign?.icpId
            ? await prisma.iCP.findFirst({ where: { id: lead.campaign.icpId, teamId }, select: { name: true, criteria: true } })
            : null;
        return NextResponse.json({
            ...lead,
            instagramSource,
            consentChannels: await loadConsentChannels(lead.id),
            icpFitView: leadFitView(icp, lead),
        });
    } catch (error) {
        return handleAPIError(error);
    }
}

export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
    try {
        const { id } = await params;
        const { lead: existingLead, teamId, userId } = await requireLeadContext(id, TeamRole.MEMBER);
        const parsed = await parseBody(req, patchLeadSchema);
        if (!parsed.ok) return parsed.response;
        const body = parsed.data;

        // STRICT ALLOWLIST: Only user-editable fields are permitted.
        // System-managed fields (pipelineState, intentScore, leadScore, isEnriched,
        // hotAt, lastScoredAt, churnRisk, clusterLabel, optimalSendHour, etc.)
        // must be updated through their dedicated service methods, not via direct PATCH.
        const ALLOWED_PATCH_FIELDS = new Set([
            "fullName", "email", "phone", "linkedIn",
            "company", "domain", "jobTitle", "location",
            "status", "tags", "crmId", "value",
            "consentObtained",
            "whatsappConsent", "whatsappConsentAt", "whatsappConsentBy", "whatsappNumber",
            "preferredMeetingType", "meetingLocation",
        ]);

        const safeData: Record<string, any> = {};
        for (const [key, val] of Object.entries(body ?? {})) {
            if (ALLOWED_PATCH_FIELDS.has(key)) {
                safeData[key] = val;
            }
        }

        if (typeof safeData.linkedIn === "string") safeData.linkedIn = linkedInForStorage(safeData.linkedIn);

        if (typeof safeData.domain === "string") {
            const domain = tryNormalizeDomain(safeData.domain);
            if (!domain && safeData.domain.trim()) {
                throw new APIError("Enter a valid domain, such as example.com.", 400, "VALIDATION_ERROR");
            }
            safeData.domain = domain;
        }

        if (Object.keys(safeData).length === 0) {
            throw new APIError("No valid fields supplied for update", 400, "VALIDATION_ERROR");
        }

        const actionFields = ["status", "email", "company", "domain", "fullName", "linkedIn"] as const;
        if (actionFields.some(field => field in safeData && safeData[field] !== existingLead[field])) {
            const { onLeadHumanAction } = await import("@/modules/inbox/replySubsequenceService");
            await onLeadHumanAction(teamId, id, userId, "manual_status_change");
        }
        const updateResult = await prisma.lead.updateMany({
            where: { id, teamId },
            data: safeData
        });

        if (updateResult.count !== 1) {
            throw new APIError("Lead not found", 404, "NOT_FOUND");
        }

        // The consent button flips consentObtained; the ledger is what sends read, so it has to follow the flag.
        if (safeData.consentObtained === true && existingLead.consentObtained !== true) {
            await recordCaptureConsent({
                leadId: id,
                userId,
                method: "WEB_FORM",
                channel: "EMAIL",
                notes: "Consent switched on in the lead page",
                proof: "Toggled on by a team member",
            });
        } else if (safeData.consentObtained === false && existingLead.consentObtained === true) {
            await prisma.consentLedger.updateMany({
                where: { leadId: id, status: "GRANTED" },
                data: { status: "REVOKED", revokedAt: new Date() },
            });
        }

        const changedFields = Object.entries(safeData).filter(
            ([key, val]) => (existingLead as any)[key] !== val
        );
        if (changedFields.length > 0) {
            await recordLeadDataSources(
                changedFields.map(([field, value]) => ({
                    leadId: id,
                    field,
                    source: "MANUAL" as const,
                    value: value === null || value === undefined ? "" : String(value),
                }))
            );
        }

        // The stored score, which the list sorts and filters by, follows an edit to what it is made from.
        const icpId = existingLead.campaign?.icpId;
        if (icpId && (["jobTitle", "location", "domain"] as const).some((f) => f in safeData && safeData[f] !== existingLead[f])) {
            await rescoreIcpLeads(teamId, icpId, [id]);
        }

        const lead = await prisma.lead.findFirst({
            where: { id, teamId },
            include: { campaign: true, channelStatuses: true, leadActivities: { orderBy: { createdAt: "desc" }, take: 50 } },
        });

        return NextResponse.json({ ...lead, consentChannels: await loadConsentChannels(id) });
    } catch (error) {
        return handleAPIError(error);
    }
}
