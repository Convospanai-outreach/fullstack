import { logger, logCriticalAlert } from "@/lib/logger";
import { JobPayload } from "@/lib/queue";
import { PROCESSED_LEAD_STATUSES } from "@/lib/campaignLeadStatus";
import { maskForLLM, PiiMaskingError } from "@/lib/ai/piiMask";
import { aiMaskingOn } from "@/lib/ai/maskingPolicy";

export interface DraftGenOptions {
    /** The team the lead belongs to: decides whether its data is masked. */
    teamId: string | null | undefined;
    provider?: "gemini" | "openai" | "anthropic";
}

export async function generateEmailDraftWithAI(
    campaignName: string,
    campaignDesc: string,
    lead: any,
    options: DraftGenOptions
): Promise<{ subject: string; body: string; providerUsed: string; estimatedCostUsd: number }> {
    const provider = options?.provider || (process.env["AI_PROVIDER"] as any) || "gemini";
    const apiKey = process.env["GEMINI_API_KEY"] || process.env["GOOGLE_API_KEY"];
    const leadName = lead.fullName || "there";
    const company = lead.company ? ` at ${lead.company}` : "";

    if (provider === "gemini" && apiKey) {
        try {
            let GoogleGenerativeAI: any;
            try {
                GoogleGenerativeAI = (await import("@google/generative-ai")).GoogleGenerativeAI;
            } catch {
                GoogleGenerativeAI = undefined;
            }

            if (GoogleGenerativeAI) {
                const genAI = new GoogleGenerativeAI(apiKey);
                const model = genAI.getGenerativeModel({ model: process.env["GEMINI_MODEL"] || "gemini-2.0-flash" });

                const prompt = `Write a personalized high-converting cold email for outreach campaign "${campaignName}".
Description/Goal: ${campaignDesc || "B2B partnership outreach"}
Recipient Name: ${leadName}
Recipient Company: ${lead.company || "Unknown"}

Format output strictly as JSON with keys "subject" and "body".
Do not include markdown backticks or extra commentary.`;

                // DPDP: the model sees placeholders, not the lead's name, email or phone. Throws if masking fails,
                // and then nothing is sent to the model.
                const masked = maskForLLM({ prompt }, lead.fullName ? [String(lead.fullName)] : undefined, await aiMaskingOn(options?.teamId));
                const result = await model.generateContent(masked.prompt);
                const text = result.response.text().trim();
                const cleanJson = text.replace(/^```json\s*/i, "").replace(/\s*```$/i, "");
                const parsed = JSON.parse(cleanJson);
                if (parsed.subject && parsed.body) {
                    return {
                        subject: masked.restore(String(parsed.subject)),
                        body: masked.restore(String(parsed.body)),
                        providerUsed: "gemini-2.0-flash",
                        estimatedCostUsd: 0.0001,
                    };
                }
            }
        } catch (err: any) {
            // Masking is a compliance step: its failure must stop the draft, not quietly become a template.
            if (err instanceof PiiMaskingError) throw err;
            logger.warn("[AI Draft Generation] Fallback to template due to Gemini API notice:", err?.message || err);
        }
    }

    // Fallback personalized email draft generator
    return {
        subject: `Quick question regarding ${lead.company || campaignName}`,
        body: `Hi ${leadName},\n\nI was following your work${company} and wanted to reach out regarding ${campaignName}.\n\n${campaignDesc || "We help teams scale their outreach workflows with AI automation."}\n\nWould you be open to a quick 10-minute chat this week?\n\nBest regards,`,
        providerUsed: "template-fallback",
        estimatedCostUsd: 0,
    };
}

export async function handleCampaignExecution(payload: JobPayload) {
    const { campaignId, teamId } = payload;

    if (!campaignId) {
        throw new Error("campaign_execution: campaignId is required");
    }

    const { prisma } = await import("@/lib/db");

    // 1. Load campaign
    const campaign = await prisma.campaign.findUnique({
        where: { id: campaignId },
        include: { leadList: true },
    });

    if (!campaign) {
        throw new Error(`Campaign ${campaignId} not found`);
    }

    // 2. Update status to active
    await prisma.campaign.update({
        where: { id: campaignId },
        data: { status: "active" },
    });

    // 3. Get leads attached to campaign or team
    let leads = campaign.leadList;
    if (!leads || leads.length === 0) {
        leads = await prisma.lead.findMany({
            where: { campaignId },
            take: 50,
        });
    }
    const activeTeamId = teamId || campaign.teamId;
    if ((!leads || leads.length === 0) && activeTeamId) {
        leads = await prisma.lead.findMany({
            where: { teamId: activeTeamId },
            take: 10,
        });
    }

    // 4. Generate AI drafts directly for each lead with Circuit Breaker
    let enqueued = 0;
    let consecutiveFailures = 0;
    let totalCostEst = 0;

    for (const lead of leads) {
        try {
            // Idempotency guard: skip leads that already have a draft for this campaign, but ensure approval exists
            const existingDraft = await prisma.email.findFirst({
                where: { leadId: lead.id, campaignId: campaign.id, status: { in: ["draft", "DRAFT", "draft_ready", "DRAFT_READY"] } },
                select: { id: true, subject: true, body: true },
            });
            if (existingDraft) {
                if (activeTeamId) {
                    let requesterId = campaign.ownerId || payload.userId;
                    if (!requesterId) {
                        const teamUser = await prisma.user.findFirst({
                            where: { memberships: { some: { teamId: activeTeamId } } },
                        });
                        requesterId = teamUser?.id;
                    }
                    if (requesterId) {
                        const existingApproval = await prisma.approvalRequest.findFirst({
                            where: { entityId: existingDraft.id },
                        });
                        if (!existingApproval) {
                            await prisma.approvalRequest.create({
                                data: {
                                    teamId: activeTeamId,
                                    requesterId,
                                    actionType: "SEND_EMAIL_DRAFT",
                                    entityType: "Email",
                                    entityId: existingDraft.id,
                                    status: "PENDING",
                                    reason: `AI draft generated for ${lead.email || lead.fullName || "lead"} in campaign ${campaign.name}`,
                                    payload: {
                                        emailId: existingDraft.id,
                                        leadId: lead.id,
                                        campaignId: campaign.id,
                                        subject: existingDraft.subject,
                                        body: existingDraft.body,
                                    },
                                },
                            }).catch((err) => {
                                logCriticalAlert("APPROVAL_CREATION_FAILED_IDEMPOTENCY", { emailId: existingDraft.id, teamId: activeTeamId, error: err?.message || err });
                                logger.error(`[campaign_execution] Failed to create ApprovalRequest for existing draft ${existingDraft.id}:`, err?.message || err);
                            });
                        }
                    }
                }
                logger.info(`[campaign_execution] Idempotency guard: draft handled for lead ${lead.id}`);
                enqueued++;
                continue;
            }

            const { subject, body, providerUsed, estimatedCostUsd } = await generateEmailDraftWithAI(
                campaign.name,
                campaign.description || "",
                lead,
                { teamId: activeTeamId }
            );

            // Atomic: email + lead status + approval request all succeed or all roll back
            await prisma.$transaction(async (tx) => {
                const createdEmail = await tx.email.create({
                    data: {
                        leadId: lead.id,
                        campaignId: campaign.id,
                        subject,
                        body,
                        status: "draft",
                    },
                });

                await tx.lead.update({
                    where: { id: lead.id },
                    data: { status: "DRAFT_READY", campaignId: campaign.id },
                });

                if (activeTeamId) {
                    let requesterId = campaign.ownerId || payload.userId;
                    if (!requesterId) {
                        const teamUser = await tx.user.findFirst({
                            where: { memberships: { some: { teamId: activeTeamId } } },
                        });
                        requesterId = teamUser?.id;
                    }

                    if (!requesterId) {
                        logCriticalAlert("APPROVAL_REQUESTER_UNRESOLVED", { emailId: createdEmail.id, teamId: activeTeamId });
                        logger.error(`[campaign_execution] CRITICAL: Failed to assign ApprovalRequest for email ${createdEmail.id}. No valid user exists.`);
                        throw new Error(`[campaign_execution] Approval gate failed: No valid requester user found for team ${activeTeamId}`);
                    }

                    try {
                        await tx.approvalRequest.create({
                            data: {
                                teamId: activeTeamId,
                                requesterId,
                                actionType: "SEND_EMAIL_DRAFT",
                                entityType: "Email",
                                entityId: createdEmail.id,
                                status: "PENDING",
                                reason: `AI draft generated for ${lead.email || lead.fullName || "lead"} in campaign ${campaign.name}`,
                                payload: {
                                    emailId: createdEmail.id,
                                    leadId: lead.id,
                                    campaignId: campaign.id,
                                    subject,
                                    body,
                                },
                            },
                        });
                    } catch (approvalErr: any) {
                        logCriticalAlert("APPROVAL_REQUEST_CREATION_FAILED", { emailId: createdEmail.id, teamId: activeTeamId, error: approvalErr?.message });
                        logger.error(`[campaign_execution] CRITICAL: Failed to create ApprovalRequest for draft ${createdEmail.id}:`, approvalErr?.message || approvalErr);
                        throw approvalErr; // Throw to roll back transaction so email draft is never left orphaned
                    }
                }
            });

            enqueued++;
            consecutiveFailures = 0;
            totalCostEst += estimatedCostUsd;

            logger.info("[AI Draft Telemetry] Cost & approval gate logged:", {
                campaignId: campaign.id,
                leadId: lead.id,
                provider: providerUsed,
                costEst: estimatedCostUsd,
            });
        } catch (err: any) {
            consecutiveFailures++;
            logger.error(`[campaign_execution] Failed draft for lead ${lead.id}:`, err?.message || err);

            // Circuit Breaker: Halt after 3 consecutive generation failures
            if (consecutiveFailures >= 3) {
                await prisma.campaign.update({
                    where: { id: campaignId },
                    data: { status: "review_required" },
                });
                logger.error(`[Circuit Breaker] Tripped after ${consecutiveFailures} consecutive failures on campaign ${campaignId}`);
                throw new Error(`Draft generation halted after 3 consecutive failures. Campaign ${campaignId} flagged for review.`);
            }
        }
    }

    // 5. Update campaign completedCount based on actual completed leads
    if (enqueued > 0) {
        const realCompletedCount = await prisma.lead.count({
            where: {
                campaignId,
                status: { in: PROCESSED_LEAD_STATUSES },
            },
        });

        const targetLeadCount = await prisma.lead.count({
            where: { campaignId },
        });

        const cappedCompletedCount = targetLeadCount > 0
            ? Math.min(realCompletedCount, targetLeadCount)
            : realCompletedCount;

        await prisma.campaign.update({
            where: { id: campaignId },
            data: { completedCount: cappedCompletedCount },
        });
    }

    logger.info("[campaign_execution] Generated drafts directly for campaign", { campaignId, enqueued, totalCostEst });
    return { success: true, enqueued, totalCostEst, status: "active" };
}
