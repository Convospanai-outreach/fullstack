import { randomUUID } from "node:crypto";
import { prisma } from "@/lib/db";
import { logger } from "@/lib/logger";
import { aiService, extractJsonBlock } from "@/lib/aiService";
import { CrystalService } from "@/modules/crystal-knows/service/crystalService";
import { buildLegacyBatchPrompt, campaignGoal } from "@/lib/ai/legacyDraftPrompt";
import { clampGeneratedText, enforceAIPromptPolicy } from "@/lib/aiInputGuardrails";
import { heldLeads } from "@/modules/lead-check/leadGate";

const GUIDANCE_CONCURRENCY = 10;
const BATCH_TASK_TYPE = "EMAIL_DRAFT_BATCH";

function buildDraftPrompt(lead: unknown, icp: unknown, goal: string, personalityGuidance: string): string {
    // Close to aiService.generateEmailDraft's prompt, so a BATCH-mode campaign produces the same style
    // of draft a REALTIME campaign would - this is a cheaper delivery path, not a different prompt.
    return enforceAIPromptPolicy(buildLegacyBatchPrompt({ lead, icp, goal, personalityGuidance }), { surface: "EMAIL", label: "Email generation prompt" });
}

/** `heldLeadIds`: leads the lead check does not let have a first message yet. No draft is paid for them; batchId is null when no lead is left to write to. */
export async function submitBatch(campaignId: string, teamId: string): Promise<{ batchId: string | null; itemCount: number; heldLeadIds: string[] }> {
    const [all, campaign, paid] = await Promise.all([
        prisma.lead.findMany({
            where: { campaignId, teamId, isEnriched: true, email: { not: null } },
            include: { emails: { where: { campaignId }, select: { id: true }, take: 1 } },
        }),
        prisma.campaign.findUnique({ where: { id: campaignId }, include: { icp: true } }),
        prisma.aiDraftBatchItem.findMany({ where: { batch: { campaignId } }, select: { leadId: true } }),
    ]);

    if (all.length === 0) {
        throw new Error(`No enriched leads with an email found for campaign ${campaignId}`);
    }

    // As in campaign-worker: a lead that has an email of this campaign, sent or a draft, does not get a second one.
    // Neither does a lead that is in a batch of this campaign: that draft is paid for, and may still be on its way.
    const inBatch = new Set(paid.map((item) => item.leadId));
    const enriched = all.filter(({ id, emails }) => !emails?.length && !inBatch.has(id)).map(({ emails: _emails, ...lead }) => lead);
    const held = await heldLeads(enriched.map((lead) => lead.id));
    const heldLeadIds = [...held.keys()];
    const leads = enriched.filter((lead) => !held.has(lead.id));
    if (leads.length === 0) return { batchId: null, itemCount: 0, heldLeadIds };

    const icp = campaign?.icp?.criteria ?? null;
    const goal = campaignGoal(campaign ?? {});

    // Stored guidance is read straight off the lead; only legacy leads hit Crystal (free). Chunked so a big
    // campaign of legacy leads doesn't fire hundreds of simultaneous requests and trip Crystal's rate limit.
    const guidance: string[] = [];
    for (let i = 0; i < leads.length; i += GUIDANCE_CONCURRENCY) {
        const chunk = leads.slice(i, i + GUIDANCE_CONCURRENCY);
        guidance.push(
            ...(await Promise.all(
                chunk.map((lead) => CrystalService.getGuidanceForLead(teamId, lead, "write a cold outreach email").catch(() => ""))
            ))
        );
    }

    // One id per request, not the lead's: the column is unique, and a lead can be in batches of more than one campaign.
    const customIds = leads.map(() => randomUUID());

    // aiService owns the provider call: the input policy, credit reservation and usage logging.
    const messageBatch = await aiService.submitMessageBatch(
        leads.map((lead, i) => ({ customId: customIds[i], prompt: buildDraftPrompt(lead, icp, goal, guidance[i]) })),
        teamId,
        { taskType: BATCH_TASK_TYPE, surface: "EMAIL", teamVoice: "email" }
    );

    const batch = await prisma.aiDraftBatch.create({
        data: {
            campaignId,
            teamId,
            provider: "anthropic",
            providerBatchId: messageBatch.providerBatchId,
            status: "submitted",
            itemCount: leads.length,
        },
    });

    await prisma.aiDraftBatchItem.createMany({
        data: leads.map((lead, i) => ({
            batchId: batch.id,
            leadId: lead.id,
            customId: customIds[i],
            status: "pending",
        })),
    });

    logger.info(`[BatchDraft] Submitted batch ${messageBatch.providerBatchId} for campaign ${campaignId} (${leads.length} leads)`);

    return { batchId: batch.id, itemCount: leads.length, heldLeadIds };
}

export async function pollBatch(batchId: string): Promise<{ ready: boolean }> {
    const batch = await prisma.aiDraftBatch.findUnique({ where: { id: batchId } });
    if (!batch) throw new Error(`AiDraftBatch ${batchId} not found`);
    if (batch.status === "completed") return { ready: true };

    if (!(await aiService.isMessageBatchDone(batch.providerBatchId, batch.teamId))) {
        await prisma.aiDraftBatch.update({
            where: { id: batchId },
            data: { status: "polling", pollAttempts: { increment: 1 } },
        });
        return { ready: false };
    }

    const results = await aiService.readMessageBatchResults(batch.providerBatchId, batch.teamId, { taskType: BATCH_TASK_TYPE });
    // updateMany: a lead deleted while the batch ran has no row left, which must not fail the others.
    for (const line of results) {
        if (line.text !== null) {
            const text = line.text;
            try {
                const json = JSON.parse(extractJsonBlock(text));
                await prisma.aiDraftBatchItem.updateMany({
                    where: { customId: line.customId },
                    data: {
                        status: "succeeded",
                        subject: clampGeneratedText(String(json.subject || ""), 160),
                        body: clampGeneratedText(String(json.body || ""), 2200),
                    },
                });
            } catch (parseErr: any) {
                await prisma.aiDraftBatchItem.updateMany({
                    where: { customId: line.customId },
                    data: { status: "failed", error: `Failed to parse draft: ${parseErr?.message ?? "unknown error"}` },
                });
            }
        } else {
            await prisma.aiDraftBatchItem.updateMany({
                where: { customId: line.customId },
                data: { status: "failed", error: line.resultType },
            });
        }
    }

    await prisma.aiDraftBatch.update({
        where: { id: batchId },
        data: { status: "completed", completedAt: new Date() },
    });

    return { ready: true };
}
