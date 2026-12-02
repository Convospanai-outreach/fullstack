import { prisma } from "@/lib/db";
import { CallerBriefService } from "@/modules/caller/CallerBriefService";
import { teamHasCrystalApiKey } from "@/modules/crystal-knows/crystalCredentials";
import { readIcpCriteria } from "@/modules/icp-builder/service/icpCriteria";

// The context capsule shown on an outreach email waiting for approval: what has happened with this person so far, who
// the campaign is aimed at (ICP) and how they like to be written to (Crystal). Built only when a reviewer opens it.
// Rule-based facts only; the AI summary is separate and made only on request.

const MESSAGE_APPROVALS = new Set(["MESSAGE_SEND", "SEND_EMAIL_DRAFT"]);
const SENT_STATUSES = ["sent", "bounced"];
const TIMELINE_ITEMS = 8;
const SNIPPET = 200;

type Payload = { leadId?: unknown; campaignId?: unknown; channel?: unknown; subject?: unknown };

const clip = (text: string, max: number) => {
    const flat = text.replace(/\s+/g, " ").trim();
    return flat.length > max ? `${flat.slice(0, max)}…` : flat;
};

/** The lead an outreach approval is about. MESSAGE_SEND also names it in entityId ("<leadId>:<channel>"). */
export function approvalLeadId(approval: { actionType: string; entityId: string; payload: unknown }): string | null {
    if (!MESSAGE_APPROVALS.has(approval.actionType)) return null;
    const fromPayload = (approval.payload as Payload | null)?.leadId;
    if (typeof fromPayload === "string" && fromPayload) return fromPayload;
    if (approval.actionType === "MESSAGE_SEND") return approval.entityId.split(":")[0] || null;
    return null;
}

async function loadApproval(approvalId: string, teamId: string) {
    return prisma.approvalRequest.findFirst({
        where: { id: approvalId, teamId },
        select: { id: true, actionType: true, entityId: true, payload: true, contextSummary: true, contextSummaryAt: true },
    });
}

type Brief = NonNullable<Awaited<ReturnType<typeof CallerBriefService.getBrief>>>;

export type ApprovalContext = {
    lead: { id: string; name: string | null; company: string | null; jobTitle: string | null };
    channel: string | null;
    history: { emailsSent: number; opened: number; clicked: number; replies: number; lastTouchAt: Date | null };
    lastReply: { at: Date; channel: string; text: string; outcome: string | null } | null;
    timeline: { at: Date; channel: string; kind: string; text: string }[];
    icp: { name: string; industries: string[]; roles: string[]; size: string | null; markets: string[] } | null;
    personality: { discType: string | null; archetype: string | null; guidance: string | null } | null;
    crystalConfigured: boolean;
    summary: { text: string; at: Date } | null;
};

// Messages with their text. The email "replied" marker is left out: it carries the subject, not what they said,
// and the reply itself is already a message.
const INBOUND = new Set(["inbound", "received"]);
const CONVERSATION_KINDS = new Set(["sent", "inbound", "outbound", "received"]);

function lastReplyFrom(brief: Brief): ApprovalContext["lastReply"] {
    // Only a reply with its text; the email "replied" marker carries the subject, not what they said.
    const reply = brief.timeline.find((item) => INBOUND.has(item.kind));
    if (!reply) return null;
    return { at: reply.at, channel: reply.channel, text: clip(reply.summary, SNIPPET), outcome: brief.lead.replyOutcome ?? null };
}

/** null when the approval is not this team's, is not an outreach message, or its lead is not in the team. */
export async function buildApprovalContext(approvalId: string, teamId: string): Promise<ApprovalContext | null> {
    const approval = await loadApproval(approvalId, teamId);
    if (!approval) return null;
    const leadId = approvalLeadId(approval);
    if (!leadId) return null;
    const brief = await CallerBriefService.getBrief(leadId, teamId);
    if (!brief) return null;

    const payload = (approval.payload as Payload | null) ?? {};
    const campaignId = typeof payload.campaignId === "string" ? payload.campaignId : null;
    const [lead, emailsSent, crystalConfigured] = await Promise.all([
        prisma.lead.findFirst({ where: { id: leadId, teamId }, select: { campaignId: true } }),
        prisma.email.count({ where: { leadId, status: { in: SENT_STATUSES } } }),
        teamHasCrystalApiKey(teamId).catch(() => false),
    ]);
    const icpCampaignId = campaignId ?? lead?.campaignId ?? null;
    const campaign = icpCampaignId
        ? await prisma.campaign.findFirst({ where: { id: icpCampaignId, teamId }, select: { icp: { select: { name: true, criteria: true } } } })
        : null;
    const icp = campaign?.icp
        ? (() => {
              const facts = readIcpCriteria(campaign.icp.criteria);
              return { name: campaign.icp.name, industries: facts.industries, roles: facts.roles, size: facts.size || null, markets: facts.geographies };
          })()
        : null;

    const conversation = brief.timeline.filter((item) => CONVERSATION_KINDS.has(item.kind));
    const crystal = brief.crystal;
    return {
        lead: { id: brief.lead.id, name: brief.lead.fullName ?? null, company: brief.lead.company ?? null, jobTitle: brief.lead.jobTitle ?? null },
        channel: typeof payload.channel === "string" ? payload.channel : approval.actionType === "SEND_EMAIL_DRAFT" ? "EMAIL" : null,
        history: {
            emailsSent,
            opened: brief.outreach.opened,
            clicked: brief.outreach.clicked,
            // A reply seen only as an email marker (no message stored) still counts.
            replies: Math.max(conversation.filter((item) => INBOUND.has(item.kind)).length, brief.outreach.replied),
            lastTouchAt: conversation[0]?.at ?? null,
        },
        lastReply: lastReplyFrom(brief),
        timeline: conversation.slice(0, TIMELINE_ITEMS).map((item) => ({ at: item.at, channel: item.channel, kind: item.kind, text: clip(item.summary, SNIPPET) })),
        icp,
        personality: crystal
            ? { discType: crystal.discType ?? null, archetype: crystal.archetype ?? null, guidance: crystal.prompt ? clip(crystal.prompt, 600) : null }
            : null,
        crystalConfigured,
        summary: approval.contextSummary && approval.contextSummaryAt ? { text: approval.contextSummary, at: approval.contextSummaryAt } : null,
    };
}

/** The conversation as plain lines for the AI summary, oldest first, with the email about to be approved last. */
export function conversationForSummary(context: ApprovalContext, draftSubject: string | null): string {
    const lines = [...context.timeline]
        .reverse()
        .map((item) => `${item.at.toISOString().slice(0, 10)} ${INBOUND.has(item.kind) ? "Prospect" : "Us"} (${item.channel.toLowerCase()}): ${item.text}`);
    if (!lines.length) lines.push("No messages yet.");
    if (draftSubject) lines.push(`Next email waiting for approval, subject: ${draftSubject}`);
    return lines.join("\n");
}

/**
 * Makes the AI summary once and keeps it on the approval. Only contextSummary columns are written, never payload,
 * which holds the text that approval sends. Returns null when the approval is not found for this team.
 */
export async function summarizeApprovalContext(approvalId: string, teamId: string, actorId: string) {
    const context = await buildApprovalContext(approvalId, teamId);
    if (!context) return null;
    if (context.summary) return context.summary;
    const approval = await loadApproval(approvalId, teamId);
    const subject = (approval?.payload as Payload | null)?.subject;
    const { aiService } = await import("@/lib/aiService");
    const text = await aiService.summarizeApprovalConversation(conversationForSummary(context, typeof subject === "string" ? subject : null), teamId, {
        actorId,
        ...(context.lead.name ? { piiNames: [context.lead.name] } : {}),
    });
    const at = new Date();
    await prisma.approvalRequest.updateMany({ where: { id: approvalId, teamId }, data: { contextSummary: text, contextSummaryAt: at } });
    return { text, at };
}
