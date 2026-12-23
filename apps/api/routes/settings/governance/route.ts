import { NextResponse } from "next/server";
import { getCurrentContext } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { audit } from "@/lib/governance/audit";
import { APIError, handleAPIError } from "@/lib/apiResponse";

export async function GET() {
    const { userId, teamId } = await getCurrentContext();
    if (!userId || !teamId) {
        return handleAPIError(new APIError("Unauthorized", 401, "UNAUTHORIZED"));
    }

    try {
        const { Permission, authorizePermission } = await import("@/lib/permissions");
        await authorizePermission(userId, teamId, Permission.MANAGE_POLICY);

        let policy = await prisma.organizationPolicy.findUnique({
            where: { organizationId: teamId }
        });

        // Initialize if not exists
        if (!policy) {
            policy = await prisma.organizationPolicy.create({
                data: { organizationId: teamId }
            });
        }

        return NextResponse.json(policy);
    } catch (error: any) {
        console.error("[Governance API] GET error:", error);
        return handleAPIError(error);
    }
}

export async function PUT(req: Request) {
    const { userId, teamId } = await getCurrentContext();
    if (!userId || !teamId) {
        return handleAPIError(new APIError("Unauthorized", 401, "UNAUTHORIZED"));
    }

    // RBAC: Granular Permission Check
    try {
        const { Permission, authorizePermission } = await import("@/lib/permissions");
        await authorizePermission(userId, teamId, Permission.MANAGE_POLICY);

        const body = await req.json();

        // Sanitize white-list of fields
        const {
            maxDailyActions,
            maxCampaigns,
            maxAgents,
            allowInMail,
            allowScraping,
            allowUploads,
            requiresApprovalForCampaign,
            requiresMessageApproval,
            requiresWhatsAppApproval,
            requiresLeadCheck,
            usesStageRules,
            checksMessages,
            mcpShareLeadDetails,
            maskAiPersonalData,
            blockedKeywords,
            detectPII,
            restrictedTone
        } = body;

        const updateData: any = {};
        if (typeof maxDailyActions === 'number') updateData.maxDailyActions = maxDailyActions;
        if (typeof maxCampaigns === 'number') updateData.maxCampaigns = maxCampaigns;
        if (typeof maxAgents === 'number') updateData.maxAgents = maxAgents;
        if (typeof allowInMail === 'boolean') updateData.allowInMail = allowInMail;
        if (typeof allowScraping === 'boolean') updateData.allowScraping = allowScraping;
        if (typeof allowUploads === 'boolean') updateData.allowUploads = allowUploads;
        if (typeof requiresApprovalForCampaign === 'boolean') updateData.requiresApprovalForCampaign = requiresApprovalForCampaign;
        if (typeof requiresMessageApproval === 'boolean') updateData.requiresMessageApproval = requiresMessageApproval;
        if (typeof requiresWhatsAppApproval === 'boolean') updateData.requiresWhatsAppApproval = requiresWhatsAppApproval;
        if (typeof requiresLeadCheck === 'boolean') updateData.requiresLeadCheck = requiresLeadCheck;
        if (typeof usesStageRules === 'boolean') updateData.usesStageRules = usesStageRules;
        if (typeof checksMessages === 'boolean') updateData.checksMessages = checksMessages;
        if (typeof mcpShareLeadDetails === 'boolean') updateData.mcpShareLeadDetails = mcpShareLeadDetails;
        if (typeof maskAiPersonalData === 'boolean') updateData.maskAiPersonalData = maskAiPersonalData;
        if (Array.isArray(blockedKeywords)) updateData.blockedKeywords = blockedKeywords;
        if (typeof detectPII === 'boolean') updateData.detectPII = detectPII;
        if (typeof restrictedTone === 'string') updateData.restrictedTone = restrictedTone;

        // A paid add-on: only a team we granted it to can switch it on. It is granted in the superadmin panel, never here.
        if (updateData.maskAiPersonalData === true) {
            const granted = await prisma.organizationPolicy.findUnique({ where: { organizationId: teamId }, select: { aiMaskingPurchased: true } });
            if (granted?.aiMaskingPurchased !== true) {
                return handleAPIError(new APIError("Hiding personal data from AI models is a paid add-on. Contact us to add it to your workspace.", 403, "PAID_FEATURE"));
            }
        }

        const updatedPolicy = await prisma.organizationPolicy.update({
            where: { organizationId: teamId },
            data: updateData
        });

        await audit({
            actorId: userId,
            orgId: teamId,
            action: "UPDATE_POLICY",
            entity: "OrganizationPolicy",
            entityId: updatedPolicy.id,
            metadata: updateData
        });

        return NextResponse.json(updatedPolicy);
    } catch (error: any) {
        console.error("[Governance API] PUT error:", error);
        return handleAPIError(error);
    }
}
