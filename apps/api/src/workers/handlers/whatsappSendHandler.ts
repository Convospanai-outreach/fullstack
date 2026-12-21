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

    try {
        // Inside the try: resolving claims the approval (EXECUTING) before it re-reads the row, and a failure there must not strand it.
        const approved = await resolveApprovedMessage(approvedMessageId, teamId);
        if (approved.state !== "ready") return { skipped: approved.state };
        return await sendApproved(payload, approved.body, approvedMessageId, teamId, leadId, isTemplate);
    } catch (error) {
        // The approval is claimed (EXECUTING), so a retry would be skipped: hand it to a person instead.
        await settleMessageApproval(approvedMessageId, teamId, "NEEDS_ATTENTION", "The message could not be sent because of an error. Check the conversation before sending again.");
        throw error;
    }
}

async function sendApproved(payload: JobPayload, body: string, approvedMessageId: string, teamId: string, leadId: string, isTemplate: boolean) {
    const approved = { body };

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

    // The message is out. Whatever fails from here must not leave the approval in EXECUTING, which a retry skips.
    try {
        await TemplateGuard.recordMessageSent(leadId, approved.body, isTemplate, sent.providerMessageId);
    } catch (error) {
        console.error("[WhatsAppSend] Sent but could not record the message", error instanceof Error ? error.message : error);
    }
    // The message is out, so failing to record that must not be reported as "could not be sent" (a person would send it twice).
    try {
        await settleMessageApproval(approvedMessageId, teamId, "SENT");
    } catch (error) {
        console.error("[WhatsAppSend] Sent but could not mark the approval as sent", error instanceof Error ? error.message : error);
    }
    // An approved Inbox reply is answered now: mark the reply read, as a direct Inbox send does.
    if (typeof payload.replyMessageId === "string") {
        try {
            await prisma.whatsAppMessage.updateMany({ where: { id: payload.replyMessageId, teamId }, data: { isRead: true } });
        } catch (error) {
            console.error("[WhatsAppSend] Could not mark the reply read", error instanceof Error ? error.message : error);
        }
    }
    if (typeof payload.userId === "string") {
        try {
            const { onLeadHumanAction } = await import("@/modules/inbox/replySubsequenceService");
            await onLeadHumanAction(teamId, leadId, payload.userId, "manual_reply");
        } catch (error) {
            console.error("[WhatsAppSend] Could not pause the sequence", error instanceof Error ? error.message : error);
        }
    }
    return { sent: true };
}
