import { NextRequest, NextResponse } from "next/server";
import { getCurrentContextFromRequest } from "@/lib/auth";
import { ConsentService } from "@/modules/whatsapp/ConsentService";
import { TemplateGuard } from "@/modules/whatsapp/TemplateGuard";
import { prisma } from "@/lib/db";
import { forbiddenUnlessRole, TeamRole } from "@/lib/permissions";
import { withFeatureGuard } from "@/lib/flags/guard";
import { WhatsAppService } from "@/services/WhatsAppService";
import { getTeamWabaConfig } from "@/modules/whatsapp/wabaCredentials";
import { logger } from "@/lib/logger";
import { holdWhatsAppSend, whatsAppApprovalRequired } from "@/modules/governance/messageApproval";
import { DO_NOT_CONTACT_MESSAGE, isDoNotContactStatus } from "@/lib/leadOptOut";

export async function POST(req: NextRequest) {
    const { userId, teamId } = await getCurrentContextFromRequest(req);

    if (!userId || !teamId) {
        return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    const forbidden = await forbiddenUnlessRole(userId, teamId, TeamRole.MEMBER);
    if (forbidden) return forbidden;

    try {
        const body = await req.json();
        const { leadId, message, isTemplate } = body;

        if (!leadId || !message) {
            return NextResponse.json(
                { error: "leadId and message are required" },
                { status: 400 }
            );
        }

        // Scoped by the caller's own teamId, not just leadId - leadId alone isn't
        // guaranteed to belong to the caller's team.
        const lead = await prisma.lead.findFirst({
            where: { id: leadId, teamId },
            select: { teamId: true, phone: true, status: true }
        });

        if (!lead || !lead.teamId) {
            return NextResponse.json({ error: "Lead or Team not found" }, { status: 404 });
        }

        if (isDoNotContactStatus(lead.status)) {
            return NextResponse.json({ error: DO_NOT_CONTACT_MESSAGE, code: "LEAD_DO_NOT_CONTACT" }, { status: 409 });
        }

        const phone = lead.phone || body.recipientPhone;
        if (!phone) {
            return NextResponse.json({ error: "Lead has no phone number associated" }, { status: 400 });
        }

        // Resolve the team's own WABA credentials. A manual send must use the
        // team's saved WhatsApp account, never fall back to the global env-var
        // account (roadmap.md item 2.5 / F-10) - falling back would send from
        // the platform's number on the team's behalf. If the team hasn't
        // connected WhatsApp, tell the caller to connect it (the UI shows this
        // as a "not connected" banner) rather than silently sending as someone
        // else. Mirrors the sequence path's getTeamWabaConfig check.
        const wabaConfig = await getTeamWabaConfig(teamId);
        if (!wabaConfig) {
            return NextResponse.json(
                { error: "WhatsApp is not connected for your team. Connect it in Settings to send messages.", code: "WABA_NOT_CONNECTED" },
                { status: 409 }
            );
        }

        // Feature Guard: Strict Execution Check
        let heldApprovalId: string | null = null;
        await withFeatureGuard("whatsapp_outbound", { teamId: lead.teamId }, async () => {
            // Step 1: Validate Consent (DPDP Act 2023)
            const consentCheck = await ConsentService.validateConsent(leadId);

            if (!consentCheck.hasConsent) {
                throw new Error(`Consent Violation: ${consentCheck.reason}`);
            }

            // Step 2: Validate Template Compliance
            const templateCheck = await TemplateGuard.validateMessage(leadId, message, isTemplate);
            if (!templateCheck.isValid) {
                throw new Error(`Template Violation: ${templateCheck.reason}`);
            }

            // Team setting (off by default): the message waits for a reviewer, who sends it from the approvals page.
            if (await whatsAppApprovalRequired(teamId)) {
                const held = await holdWhatsAppSend({
                    teamId, userId, leadId, message,
                    payload: { teamId, leadId, userId, isTemplate: isTemplate === true, ...(body.recipientPhone ? { recipientPhone: String(body.recipientPhone) } : {}) },
                });
                if (!held.send && held.held === "approval") { heldApprovalId = held.approvalId; return; }
                throw new Error("Approval could not be requested for this message.");
            }

            const { onLeadHumanAction } = await import("@/modules/inbox/replySubsequenceService");
            await onLeadHumanAction(teamId, leadId, userId, "manual_reply");
            // Step 3: Send via the team's own WABA credentials.
            const sent = await WhatsAppService.sendMessage(leadId, message, isTemplate || false, phone, wabaConfig);
            
            if (!sent) {
                throw new Error("Failed to send message via WhatsApp Service");
            }

            // Record in Database
            await TemplateGuard.recordMessageSent(leadId, message, isTemplate || false, sent.providerMessageId);
        });

        if (heldApprovalId) {
            return NextResponse.json({ success: true, status: "pending_approval", approvalId: heldApprovalId });
        }

        return NextResponse.json({
            success: true,
            status: "sent",
            compliance: { verified: true }
        });

    } catch (error: any) {
        // Specific Error Mapping for API Responses
        if (error.message.includes("Feature Access Denied")) {
            return NextResponse.json({ error: error.message }, { status: 403 });
        }
        if (error.message.includes("Consent Violation")) {
            return NextResponse.json({ error: error.message }, { status: 403 });
        }
        if (error.message.includes("Template Violation")) {
            return NextResponse.json({ error: error.message }, { status: 400 });
        }

        logger.error("[WhatsApp Send] Error:", error);
        return NextResponse.json(
            { error: "Internal server error" },
            { status: 500 }
        );
    }
}

// GET endpoint to check if a lead can receive WhatsApp messages
export async function GET(req: NextRequest) {
    const { userId, teamId } = await getCurrentContextFromRequest(req);

    if (!userId || !teamId) {
        return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const { searchParams } = new URL(req.url);
    const leadId = searchParams.get("leadId");

    if (!leadId) {
        return NextResponse.json({ error: "leadId required" }, { status: 400 });
    }

    try {
        // Scoped by the caller's own teamId, not just leadId - leadId alone isn't
        // guaranteed to belong to the caller's team.
        const lead = await prisma.lead.findFirst({ where: { id: leadId, teamId }, select: { id: true, status: true } });
        if (!lead) {
            return NextResponse.json({ error: "Lead not found" }, { status: 404 });
        }

        const consentCheck = await ConsentService.validateConsent(leadId);
        const history = await ConsentService.getConsentHistory(leadId);

        const doNotContact = isDoNotContactStatus(lead.status);

        return NextResponse.json({
            canMessage: !doNotContact && consentCheck.hasConsent,
            reason: doNotContact ? DO_NOT_CONTACT_MESSAGE : consentCheck.reason,
            consentHistory: history.map(log => ({
                action: log.action,
                timestamp: log.createdAt,
                metadata: log.metadata
            }))
        });

    } catch (error: any) {
        logger.error("[WhatsApp Check] Error:", error);
        return NextResponse.json(
            { error: "Internal server error" },
            { status: 500 }
        );
    }
}
