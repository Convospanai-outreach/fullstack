import { bannedPhrases, bannedWordsMessage, stepTexts } from "../../../../../packages/db/bannedPhrases";

type Db = Pick<(typeof import("@/lib/db"))["prisma"], "playbookRun" | "product" | "landingPage">;
type Step = Parameters<typeof stepTexts>[0][number];

/** Refused inside a transaction, so nothing of it is kept. */
export class BannedWordsError extends Error {}

/** The words the team never uses (Settings > AI agent). Loaded before a transaction, so it holds no lock while waiting for this. */
export async function loadBannedPhrases(teamId: string): Promise<string[]> {
    const { prisma } = await import("@/lib/db");
    // The newest row counts when there are several, as on apps/api (lib/ai/teamVoice.ts).
    const setting = await prisma.agentMemory.findFirst({ where: { teamId, key: "forbidden_words" }, orderBy: { createdAt: "desc" }, select: { value: true } });
    return bannedPhrases(setting?.value ?? "");
}

/** Why these steps cannot go to leads: they use one of the phrases. Null when they use none. */
export const bannedWordsInSteps = (phrases: string[], steps: Step[]): string | null => bannedWordsMessage(phrases, stepTexts(steps));

/**
 * True when what is saved in the campaign's sequence can go to leads without another check. Its status alone does not
 * tell: a drip, a plan, a product or a landing page that is switched on leaves it a draft until the first lead joins.
 */
export async function sequenceIsLive(
    db: Db,
    teamId: string,
    campaign: { id: string; aiConfig?: unknown },
    sequence: { id: string; status: string },
): Promise<boolean> {
    if (sequence.status !== "DRAFT") return true;
    if ((campaign.aiConfig as { dripPlaybook?: { active?: unknown } } | null)?.dripPlaybook?.active === true) return true;
    const select = { id: true };
    const users = await Promise.all([
        db.playbookRun.findFirst({ where: { teamId, nurtureCampaignId: campaign.id, nurtureActivatedAt: { not: null } }, select }),
        db.product.findFirst({ where: { teamId, automationsActive: true, OR: [{ cartAbandonSequenceId: sequence.id }, { postPurchaseSequenceId: sequence.id }] }, select }),
        db.landingPage.findFirst({ where: { teamId, AND: [{ instantConfirmation: { path: ["enabled"], equals: true } }, { instantConfirmation: { path: ["sequenceId"], equals: sequence.id } }] }, select }),
    ]);
    return users.some(Boolean);
}
