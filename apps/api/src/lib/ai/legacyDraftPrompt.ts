import { SURFACE_MAX_PROMPT_CHARS } from "@/lib/aiInputGuardrails";
import { TOON } from "@/lib/ai/TOON";
import { COLD_EMAIL_RULES, HUMAN_VOICE_RULES } from "@/lib/ai/writingRules";
import { AUDIENCE_RULES } from "@/modules/email-campaigner/service/audienceRules";

// The prompts behind the older email draft path (email-worker): one for a live draft, one for a batch
// draft. They live here, apart from aiService and batchDraftService, so the prompt registry can render
// and fingerprint them without loading those modules.

/** What the campaign is for, in the words of the person who made it. */
export function campaignGoal(campaign: { name?: string | null; description?: string | null }): string {
    return [campaign.name, campaign.description?.slice(0, 1000)].filter(Boolean).join(": ");
}

// A prompt over the size limit is refused and the lead gets no email, so a long profile (page research, a scraped
// profile) is cut to the room that is left. Without characters that JSON writes as two.
function fitted(lead: any, render: (lead: unknown) => string): string {
    const whole = render(lead);
    if (whole.length <= SURFACE_MAX_PROMPT_CHARS.EMAIL || !lead?.enrichedData) return whole;
    const room = SURFACE_MAX_PROMPT_CHARS.EMAIL - render({ ...lead, enrichedData: "" }).length;
    const profile = TOON.serializeTabular(lead.enrichedData).replace(/["\\\p{Cc}]+/gu, " ");
    return render({ ...lead, enrichedData: profile.slice(0, Math.max(0, room)) });
}

export function buildLegacyDraftPrompt(input: { lead: unknown; icp: unknown; goal: string; knowledgeContext: string; personalityGuidance: string }): string {
    // TOON's compact tabular serialization instead of JSON.stringify -
    // drops repeated-key/quote overhead from a full Prisma lead/ICP row,
    // cutting prompt tokens on every email-draft call.
    return fitted(input.lead, (lead) => `
You are a B2B outreach expert. Draft a cold email.

What this campaign is for (our own notes: write to this goal, do not quote the campaign's name):
${input.goal || "None"}

Lead:
${TOON.serializeTabular(lead)}

ICP:
${TOON.serializeTabular(input.icp)}

Relevant knowledge base context:
${input.knowledgeContext || "None"}

Personality guidance (DISC):
${input.personalityGuidance || "None"}

How to use the lead's location, the ICP and the personality guidance:
${AUDIENCE_RULES}

${COLD_EMAIL_RULES}

${HUMAN_VOICE_RULES}

Return JSON with keys: subject, body.
        `.trim());
}

// Close to the live prompt but without the knowledge context, and with JSON rows.
export function buildLegacyBatchPrompt(input: { lead: unknown; icp: unknown; goal: string; personalityGuidance: string }): string {
    return fitted(input.lead, (lead) => `
You are a B2B outreach expert. Draft a cold email.

What this campaign is for (our own notes: write to this goal, do not quote the campaign's name):
${input.goal || "None"}

Lead:
${JSON.stringify(lead)}

ICP:
${JSON.stringify(input.icp)}

Personality guidance (DISC):
${input.personalityGuidance || "None"}

How to use the lead's location, the ICP and the personality guidance:
${AUDIENCE_RULES}

${COLD_EMAIL_RULES}

${HUMAN_VOICE_RULES}

Return JSON with keys: subject, body.
        `.trim());
}
