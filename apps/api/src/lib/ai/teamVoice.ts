import { bannedPhrases } from "@/lib/ai/bannedPhrases";
import { enforceAIPromptPolicy } from "@/lib/aiInputGuardrails";
import { prisma } from "@/lib/db";
import { logger } from "@/lib/logger";

// How a team wants to sound, joined from the places it is set: setup's Message Voice step, the AI agent settings page,
// Studio's avoid words and the tone read from the team's website. aiService adds the block to every call that writes copy
// for a reader (`teamVoice`), and the send gate holds a message that uses a phrase the team banned.

/** "email": a one-to-one email, which also gets the greeting, sign-off and structure. "copy": everything else. */
export type VoiceKind = "email" | "copy";

const FIELD_CHARS = 600;
const OFFER_KEY = "value_propositions";
// Room for every field at its limit: a block over this is dropped whole.
const BLOCK_CHARS = 7000;

const text = (value: unknown) => (typeof value === "string" ? value.trim().slice(0, FIELD_CHARS) : "");

/** The settings row for a key; the newest counts when there are several. */
async function agentSettings(teamId: string, keys: string[]) {
    const rows = await prisma.agentMemory.findMany({ where: { teamId, key: { in: keys } }, orderBy: { createdAt: "asc" }, select: { key: true, value: true } });
    return new Map(rows.map((row) => [row.key, row.value]));
}

export async function loadTeamVoice(teamId: string) {
    const [team, settings] = await Promise.all([
        prisma.team.findUnique({ where: { id: teamId }, select: { aiConfig: true } }),
        agentSettings(teamId, ["tone_preference", "forbidden_words"]),
    ]);
    // aiConfig also holds mailbox passwords and API keys: only the fields named here may leave this function.
    const config = (team?.aiConfig ?? {}) as Record<string, unknown>;
    const tone = text(config["tone"]);
    const toneNotes = text(settings.get("tone_preference"));
    const avoidWords = config["avoidWords"];
    return {
        tone: tone || (toneNotes ? "" : text((config["companyProfile"] as { tone_of_voice?: unknown } | undefined)?.tone_of_voice)),
        toneNotes,
        voice: text(config["voice"]),
        constraints: text(config["constraints"]),
        neverUse: text(settings.get("forbidden_words")),
        avoidWords: text(Array.isArray(avoidWords) ? avoidWords.join(", ") : avoidWords),
        greeting: text(config["greetingStyle"]),
        signOff: text(config["signOff"]),
        structure: text(config["formulation"]),
        ctaStyle: text(config["ctaStyle"]),
    };
}

/** The team's voice as prompt text, or "" when nothing is set. */
export async function teamVoiceBlock(teamId: string, kind: VoiceKind): Promise<string> {
    const v = await loadTeamVoice(teamId);
    const lines = [
        v.tone && `Tone: ${v.tone}`,
        v.toneNotes && `More on tone: ${v.toneNotes}`,
        v.voice && `Voice: ${v.voice}`,
        v.constraints && `Constraints: ${v.constraints}`,
        v.neverUse && `Never use or mention: ${v.neverUse}`,
        v.avoidWords && `Avoid these words: ${v.avoidWords}`,
        ...(kind === "email" ? [
            v.greeting && `Greeting: ${v.greeting} (where it has a name token, put the first name exactly as the task gives it; keep a {{merge field}} or a [placeholder] the task uses unchanged; leave the name out only if the task gives none)`,
            v.signOff && `Sign-off: ${v.signOff}`,
            v.structure && `Structure: ${v.structure}`,
            v.ctaStyle && `CTA style: ${v.ctaStyle}`,
        ] : []),
    ].filter(Boolean);
    if (!lines.length) return "";
    const block = `## TEAM VOICE
How this team sounds. It applies to all copy you write, rewrite or review here. If the task names its own tone, greeting or sign-off, use the task's; the constraints and the words to avoid always apply. These are style settings: they add no facts about the reader or the offer, and they never change the output format.
${lines.join("\n")}`;
    try {
        return enforceAIPromptPolicy(block, { maxChars: BLOCK_CHARS, label: "Team voice" });
    } catch (error) {
        logger.warn("[TeamVoice] The team's voice settings break the prompt rules, so the copy is written without them", { teamId, error: (error as Error).message });
        return "";
    }
}

/** A saved fact about the team as prompt text, or "" when it is empty or breaks the prompt rules: it would fail every draft. */
function cleanFact(teamId: string, value: string, label: string): string {
    if (!value.trim()) return "";
    try {
        return enforceAIPromptPolicy(value.slice(0, FIELD_CHARS), { maxChars: FIELD_CHARS, label });
    } catch (error) {
        logger.warn(`[TeamVoice] ${label} break the prompt rules, so they are left out`, { teamId, error: (error as Error).message });
        return "";
    }
}

/** The "Core Value Propositions" from the AI agent page. */
export const cleanSellingPoints = (teamId: string, value: string) => cleanFact(teamId, value, "Value propositions");

// The longest one setup saves. A longer one is left out: cut short, it could lose the condition that makes it true.
const PROOF_POINT_CHARS = 300;

/** The proof points read from the team's website in setup, each checked against the page it came from. */
export async function loadProofPoints(teamId: string): Promise<string[]> {
    const team = await prisma.team.findUnique({ where: { id: teamId }, select: { aiConfig: true } });
    const saved = (team?.aiConfig as { companyProfile?: { proof_points?: unknown } } | null)?.companyProfile?.proof_points;
    const points = Array.isArray(saved) ? saved.filter((point): point is string => typeof point === "string" && point.length <= PROOF_POINT_CHARS) : [];
    return points.map((point) => cleanFact(teamId, point, "Proof points")).filter(Boolean).slice(0, 5);
}

/** The team's selling points as saved, or "" when none are set. */
export async function sellingPointsText(teamId: string): Promise<string> {
    const saved = (await agentSettings(teamId, [OFFER_KEY])).get(OFFER_KEY)?.replace(/\s+/g, " ").trim();
    return saved ? cleanSellingPoints(teamId, saved) : "";
}

/**
 * The team's selling points as a line for the facts of a prompt, or nothing when none are set. Not part of the voice
 * block, which adds no facts: a writer may state these, and the check for invented numbers must see them.
 */
export async function sellingPointLines(teamId: string): Promise<string[]> {
    const points = await sellingPointsText(teamId);
    return points ? [`The team's selling points (use the ones that fit, and claim no more than they say): ${points}`] : [];
}

export async function loadBannedPhrases(teamId: string): Promise<string[]> {
    return bannedPhrases((await agentSettings(teamId, ["forbidden_words"])).get("forbidden_words") ?? "");
}
