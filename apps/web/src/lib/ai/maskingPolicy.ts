import { prisma } from "@/lib/db";
import { piiMaskingEnabled } from "@/lib/ai/piiMask";

// Whether this team's text must be masked before it goes to an AI model: the team's own switch, or LLM_PII_MASKING
// for every team. Read on every call, so a change takes effect at once and one team's choice never reaches another's.
// A lookup that fails means masked, except when the column is not there yet: then no team can have switched it on.
export async function aiMaskingOn(teamId: string | null | undefined): Promise<boolean> {
    if (piiMaskingEnabled()) return true;
    if (!teamId) return false;
    try {
        const policy = await prisma.organizationPolicy.findUnique({ where: { organizationId: teamId }, select: { maskAiPersonalData: true } });
        return policy?.maskAiPersonalData === true;
    } catch (error) {
        return (error as { code?: string }).code !== "P2022";
    }
}
