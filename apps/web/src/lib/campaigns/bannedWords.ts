import { bannedPhrases, bannedWordsMessage, stepTexts } from "../../../../../packages/db/bannedPhrases";

type Step = Parameters<typeof stepTexts>[0][number];

/** Why these steps cannot go to leads: they use words from the team's never-use list (Settings > AI agent). Null when they use none. */
export async function bannedWordsInSteps(teamId: string, steps: Step[]): Promise<string | null> {
    const { prisma } = await import("@/lib/db");
    // The newest row counts when there are several, as on apps/api (lib/ai/teamVoice.ts).
    const setting = await prisma.agentMemory.findFirst({ where: { teamId, key: "forbidden_words" }, orderBy: { createdAt: "desc" }, select: { value: true } });
    return bannedWordsMessage(bannedPhrases(setting?.value ?? ""), stepTexts(steps));
}

/**
 * True when what is saved in the campaign's sequence can go to leads without another check. Its status alone does not
 * tell: a drip, a plan, a product or a landing page that is switched on leaves it a draft until the first lead joins.
 */
export async function sequenceIsLive(teamId: string, campaign: { id: string; aiConfig?: unknown }): Promise<boolean> {
    const { prisma } = await import("@/lib/db");
    const sequence = await prisma.campaignSequence.findFirst({ where: { campaignId: campaign.id, teamId }, orderBy: { createdAt: "asc" }, select: { id: true, status: true } });
    if (!sequence) return false;
    if (sequence.status !== "DRAFT") return true;
    if ((campaign.aiConfig as { dripPlaybook?: { active?: unknown } } | null)?.dripPlaybook?.active === true) return true;
    const select = { id: true };
    const users = await Promise.all([
        prisma.playbookRun.findFirst({ where: { teamId, nurtureCampaignId: campaign.id, nurtureActivatedAt: { not: null } }, select }),
        prisma.product.findFirst({ where: { teamId, automationsActive: true, OR: [{ cartAbandonSequenceId: sequence.id }, { postPurchaseSequenceId: sequence.id }] }, select }),
        prisma.landingPage.findFirst({ where: { teamId, AND: [{ instantConfirmation: { path: ["enabled"], equals: true } }, { instantConfirmation: { path: ["sequenceId"], equals: sequence.id } }] }, select }),
    ]);
    return users.some(Boolean);
}
