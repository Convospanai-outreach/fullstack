import { NextRequest, NextResponse } from "next/server";
import { getCurrentContext } from "@/lib/auth";
import { authorizePermission, Permission } from "@/lib/permissions";
import { isBlockedSelfApproval } from "@/lib/governance/campaignStartApproval";
import { handleEmailSending } from "@/workers/handlers/email-sending-worker";
import { internalErrorMessage } from "@/lib/internalError";

export const dynamic = "force-dynamic";

export async function POST(
    req: NextRequest,
    { params }: { params: Promise<{ id: string }> }
) {
    try {
        const { prisma } = await import("@/lib/db");
        const ctx = await getCurrentContext();
        if (!ctx.userId || !ctx.teamId) {
            return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
        }
        await authorizePermission(ctx.userId, ctx.teamId, Permission.RESOLVE_APPROVALS);

        const { id } = await params;
        const body = await req.json().catch(() => ({}));
        const { action, reason } = body;

        const approval = await prisma.approvalRequest.findUnique({
            where: { id },
        });

        if (!approval || approval.teamId !== ctx.teamId) {
            return NextResponse.json({ error: "Approval request not found" }, { status: 404 });
        }

        // Creator funnel posts: a guarded decision on the post, none of the email handling below.
        if (approval.actionType === "CONTENT_POST_PUBLISH") {
            if (action !== "APPROVE" && action !== "REJECT") {
                return NextResponse.json({ error: "action must be APPROVE or REJECT" }, { status: 400 });
            }
            const { decideContentPost } = await import("@/modules/creator-funnel/contentPostDecision");
            const decided = await decideContentPost(ctx.teamId, id, ctx.userId, action === "APPROVE" ? "APPROVED" : "REJECTED", reason || undefined);
            if (!decided) {
                return NextResponse.json({ error: "This request was already decided or withdrawn." }, { status: 409 });
            }
            const updated = await prisma.approvalRequest.findUnique({ where: { id } });
            return NextResponse.json({ success: true, approval: updated });
        }

        // AI-written messages held for review: approving queues the original send job, never a direct update.
        if (approval.actionType === "MESSAGE_SEND") {
            if (action !== "APPROVE" && action !== "REJECT" && action !== "RETRY" && action !== "WRITE" && action !== "SKIP" && action !== "RESEND") {
                return NextResponse.json({ error: "action must be APPROVE, REJECT, RETRY, WRITE, SKIP or RESEND" }, { status: 400 });
            }
            const { approveMessageSend, rejectMessageSend, resolveNeedsAttention } = await import("@/modules/governance/messageApproval");
            try {
                if (action === "RETRY" || action === "WRITE" || action === "SKIP" || action === "RESEND") {
                    const edit = {
                        ...(typeof body.subject === "string" ? { subject: body.subject } : {}),
                        ...(typeof body.body === "string" ? { body: body.body } : {}),
                    };
                    await resolveNeedsAttention(approval, ctx.teamId, ctx.userId, action, edit);
                } else if (action === "REJECT") {
                    await rejectMessageSend(id, ctx.teamId, ctx.userId, reason);
                } else {
                    const edit = {
                        ...(typeof body.subject === "string" ? { subject: body.subject } : {}),
                        ...(typeof body.body === "string" ? { body: body.body } : {}),
                    };
                    await approveMessageSend(approval, ctx.teamId, ctx.userId, edit);
                }
            } catch (err: any) {
                return NextResponse.json({ error: err?.message || "Could not update this approval." }, { status: 409 });
            }
            const updated = await prisma.approvalRequest.findUnique({ where: { id } });
            return NextResponse.json({ success: true, approval: updated });
        }

        // Claims the request first, so approving twice cannot send twice. Null: someone already decided it.
        const decide = async (data: { status: string; reviewNote?: string }) => {
            const decided = await prisma.approvalRequest.updateMany({
                where: { id, teamId: approval.teamId, status: "PENDING" },
                data: { ...data, reviewerId: ctx.userId, reviewedAt: new Date() },
            });
            return decided.count > 0 ? prisma.approvalRequest.findUnique({ where: { id } }) : null;
        };
        const alreadyDecided = () => NextResponse.json({ error: "This request was already decided." }, { status: 409 });

        if (action === "REJECT") {
            const updated = await decide({ status: "REJECTED", reviewNote: reason || "Rejected by reviewer" });
            return updated ? NextResponse.json({ success: true, approval: updated }) : alreadyDecided();
        }

        // Action === "APPROVE"
        if (await isBlockedSelfApproval(approval, ctx.userId)) {
            return NextResponse.json({ error: "Someone else on your team needs to approve a campaign start you requested." }, { status: 403 });
        }
        const updated = await decide({ status: "APPROVED" });
        if (!updated) return alreadyDecided();

        // Parse payload safely whether stored as raw JSON object or JSON string
        let sendResult: any = null;
        let payload = (approval.payload as any) || {};
        if (typeof payload === "string") {
            try {
                payload = JSON.parse(payload);
            } catch (jsonErr) {
                console.error(`[Approval API] Failed to parse JSON payload string for approval ${id}:`, jsonErr);
            }
        }

        let emailId =
            payload.emailId ||
            payload.email_id ||
            (approval.entityType?.toLowerCase() === "email" ? approval.entityId : null);

        let leadId =
            payload.leadId ||
            payload.lead_id ||
            (approval.entityType?.toLowerCase() === "lead" ? approval.entityId : null);

        let campaignId = payload.campaignId;
        let mailboxId = payload.mailboxId;

        // This payload can originate from an LLM tool call (see AgentExecutor.ts's
        // MCP_TOOL_EXECUTION approvals), so the emailId/leadId/campaignId/mailboxId embedded
        // in it aren't guaranteed to belong to this approval's own team even though the
        // ApprovalRequest row itself passed the teamId check above. Re-verify each entity
        // against ctx.teamId before mutating it or sending mail through it.
        if (campaignId) {
            const campaign = await prisma.campaign.findFirst({ where: { id: campaignId, teamId: ctx.teamId }, select: { id: true } });
            if (!campaign) campaignId = null;
        }
        if (leadId) {
            const lead = await prisma.lead.findFirst({ where: { id: leadId, teamId: ctx.teamId }, select: { id: true } });
            if (!lead) leadId = null;
        }
        if (emailId) {
            const email = await prisma.email.findFirst({ where: { id: emailId, campaign: { teamId: ctx.teamId } }, select: { id: true } });
            if (!email) emailId = null;
        }
        if (mailboxId) {
            const mailbox = await prisma.connectedMailbox.findFirst({ where: { id: mailboxId, teamId: ctx.teamId }, select: { id: true } });
            if (!mailbox) mailboxId = null;
        }

        // Update Email status from draft_ready to queued so dashboard summary reflects approval immediately
        if (emailId) {
            await prisma.email.update({
                where: { id: emailId },
                data: { status: "queued" },
            }).catch((err) => {
                console.error(`[Approval API] Failed to update Email status for emailId ${emailId}:`, err?.message || err);
                throw err;
            });
        }

        // The lead's status is not set here: handleEmailSending sets it when the email actually goes out, so a
        // delayed, held or failed send never leaves the lead showing as sent.
        const isEmailApproval =
            approval.entityType?.toLowerCase() === "email" ||
            approval.entityType?.toLowerCase() === "lead" ||
            approval.actionType?.toUpperCase().includes("SEND") ||
            approval.actionType?.toUpperCase().includes("DRAFT") ||
            approval.actionType?.toUpperCase().includes("APPROVAL");

        if (isEmailApproval && leadId && campaignId) {
            try {
                sendResult = await handleEmailSending({
                    leadId,
                    campaignId,
                    teamId: ctx.teamId,
                    mailboxId,
                    subject: payload.subject,
                    body: payload.body,
                });
            } catch (sendErr: any) {
                console.error("[Approval Send Failure]", sendErr);
                // Return success true with warning so UI updates status cleanly even if SMTP/Gmail worker handles delivery asynchronously
                sendResult = { error: sendErr?.message || String(sendErr) };
            }
        }

        return NextResponse.json({ success: true, approval: updated, sendResult });
    } catch (error: any) {
        console.error("Failed to process approval:", error);
        // A statusCode below 500 marks an error thrown on purpose, with a message meant for the caller.
        const status = error?.statusCode || 500;
        return NextResponse.json({ error: status < 500 ? error.message : internalErrorMessage(error, "Internal Server Error") }, { status });
    }
}
