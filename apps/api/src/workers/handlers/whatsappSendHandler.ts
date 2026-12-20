import { prisma } from "@/lib/db";
import type { JobPayload } from "@/lib/queue";
import { resolveApprovedMessage, settleMessageApproval } from "@/modules/governance/messageApproval";
import { ConsentService } from "@/modules/whatsapp/ConsentService";
import { TemplateGuard } from "@/modules/whatsapp/TemplateGuard";
import { getTeamWabaConfig } from "@/modules/whatsapp/wabaCredentials";
import { WhatsAppService } from "@/services/WhatsAppService";
import { isDoNotContactStatus } from "@/lib/leadOptOut";

// Sends a WhatsApp message a person wrote after a reviewer approved it. Time has passed since the
// message was held, so every check that could have changed is made again; a message that can no
// longer go out is handed back to a person (NEEDS_ATTENTION) instead of being sent or dropped.
export async function handleWhatsAppSend(payload: JobPayload) {
    const { approvedMessageId, teamId, leadId } = payload;
    const isTemplate = payload.isTemplate === true;
    if (typeof approvedMessageId !== "string" || typeof teamId !== "string" || typeof leadId !== "string") {
        throw new Error("whatsapp_send needs approvedMessageId, teamId and leadId.");
    }

    const approved = await resolveApprovedMessage(approvedMessageId, teamId);
    if (approved.state !== "ready") return { skipped: approved.state };

    const needsAttention = async (note: string) => {
        await settleMessageApproval(approvedMessageId, teamId, "NEEDS_ATTENTION", note);
        return { skipped: "needs_attention", note };
    };

    const lead = await prisma.lead.findFirst({ where: { id: leadId, teamId }, select: { phone: true, status: true } });
    if (!lead) return needsAttention("The lead no longer exists.");
    const phone = lead.phone || (typeof payload.recipientPhone === "string" ? payload.recipientPhone : "");
    if (!phone) return needsAttention("The lead has no phone number.");
    if (isDoNotContactStatus(lead.status)) return needsAttention("The lead asked not to be contacted before the message was sent.");

    const waba = await getTeamWabaConfig(teamId);
    if (!waba) return needsAttention("WhatsApp is not connected for this team.");

    const consent = await ConsentService.validateConsent(leadId);
    if (!consent.hasConsent) return needsAttention(consent.reason ?? "The lead has not agreed to WhatsApp messages.");

    const check = await TemplateGuard.validateMessage(leadId, approved.body, isTemplate);
    if (!check.isValid) return needsAttention("The 24-hour reply window closed before the message was approved, or it needs an approved template.");

    let sent: { providerMessageId: string | null } | null | undefined;
    try {
        sent = await WhatsAppService.sendMessage(leadId, approved.body, isTemplate, phone, waba);
    } catch {
        sent = null;
    }
    if (!sent) return needsAttention("WhatsApp did not accept the message. Check the conversation before sending again.");

    await TemplateGuard.recordMessageSent(leadId, approved.body, isTemplate, sent.providerMessageId);
    await settleMessageApproval(approvedMessageId, teamId, "SENT");
    return { sent: true };
}
