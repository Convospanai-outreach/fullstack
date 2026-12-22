import { NOUL_NO, NOUL_YES } from "@/lib/ai/jev";
import { prisma } from "@/lib/db";
import { TOON } from "@/lib/ai/TOON";
import type { CheckReason, CopyProvenance, MessageCheck } from "./copyProvenance";
import { judgeDraft, type ScreenDraft } from "./draftScreen";
import type { NodeAInput } from "./emailComposer";
import { findUngroundedClaims } from "./groundedClaims";

// The last check on an AI-written message, run on the exact text that would be sent (messageApproval.ts, gateAiMessage).
// Code rules first, then whether the critic read it, then Jev. The verdict is always saved with the message; it holds the
// message for a person only when the team switched that on (OrganizationPolicy.checksMessages). A check that does not
// answer is never a yes.

// Guesses until the silent run shows real numbers. LinkedIn text has its own limits (linkedinLength.ts).
const EMAIL_WORDS = { min: 15, max: 200 };
// A send waits on the answer, so each try is short.
const TIMEOUT_MS = 5000;
const RETRIES = 2;

export async function messageChecksOn(teamId: string): Promise<boolean> {
    if (!teamId) return false;
    const policy = await prisma.organizationPolicy.findUnique({ where: { organizationId: teamId }, select: { checksMessages: true } });
    return policy?.checksMessages ?? false;
}

// {{anything}}, %FIRSTNAME%, a mask token such as [EMAIL_3f9a], or square or curly brackets around words a template uses:
// [Name], [Your Company], {first_name}. Not a Markdown link.
const PLACEHOLDER = /\{\{[^{}]*\}\}|%[a-z_]{3,}%|\[[a-z]+_[0-9a-f]{4,}\]|[[{][^\][{}]*(?:\b|_)(?:(?:first|last|full|company)?names?|company|title|role|sender|signature|your|insert|hash|link|date|industry|city)(?:\b|_)[^\][{}]*[\]}](?!\()/i;

export const hasPlaceholder = (text: string) => PLACEHOLDER.test(text);

// Not split on spaces: Japanese, Chinese and Thai have none.
const words = new Intl.Segmenter(undefined, { granularity: "word" });
const wordCount = (body: string) => [...words.segment(body.replace(/<[^>]*>|&#?\w+;/g, " "))].filter((part) => part.isWordLike).length;

// Names that happen to hold a digit, not claims.
const NAMES_WITH_DIGITS = /\b[A-Z]\d{1,2}[A-Z]?\b|\b24\/7\b/g;

/** What the writer was given, without our own row ids and row dates: their digits would make a made-up number look known. */
const withoutRowNoise = (given: unknown) => JSON.parse(JSON.stringify(given, function (this: Record<string, unknown>, key, value) {
    return /^id$|Id$/.test(key) || this[key] instanceof Date ? undefined : value;
}));

const statesUnknownNumber = (given: unknown, { subject = "", body }: ScreenDraft) =>
    findUngroundedClaims(withoutRowNoise(given), { subject: subject.replace(NAMES_WITH_DIGITS, ""), body: body.replace(NAMES_WITH_DIGITS, "") }).length > 0;

const percent = (p: number) => Math.round(p * 100);

export type Facts = Record<string, string | undefined>;

// Clipped so one large profile cannot bloat the call. A profile in a shape that cannot be written out is left out.
const PROFILE_CHARS = 3000;
function clipped(data: unknown): string | undefined {
    try {
        return data ? TOON.serializeTabular(data).slice(0, PROFILE_CHARS) : undefined;
    } catch {
        return undefined;
    }
}

/** What we know about the lead, for Jev. Never throws. */
export function leadFacts(lead: { jobTitle?: string | null; company?: string | null; location?: string | null; enrichedData?: unknown; customFields?: unknown; tags?: string[] }): Facts {
    return {
        title: lead.jobTitle ?? undefined,
        company: lead.company ?? undefined,
        location: lead.location ?? undefined,
        profile: clipped(lead.enrichedData),
        own_fields: clipped(lead.customFields),
        tags: lead.tags?.join(", ") || undefined,
    };
}

/** What the sequence email was written from. The pain and hypothesis may be a campaign default, so they are named as a guess. */
export function nodeAFacts(input: NodeAInput): Facts {
    return {
        title: input.prospect_title,
        company: input.prospect_company,
        signal: `${input.signal_type}: ${input.extracted_signal}`,
        timing: input.outreach_timing,
        buyer_signals: input.knowledge_context,
        brief: input.campaign_brief,
        audience: input.audience_context,
        our_guess_not_confirmed: `${input.pain_context}. ${input.hypothesis}`,
    };
}

/** Never throws. `on` is the team's switch: with it the critic must have read the text, and Jev is asked again when it fails. */
export async function checkMessage({ draft, channel, prospect, given, provenance, teamId, on }: {
    draft: ScreenDraft;
    channel: string;
    /** What we know about the person, for Jev. */
    prospect: Facts;
    /** Everything the writer was given: a number or link that is not in it was made up. Missing for a saved sequence email. */
    given?: unknown;
    provenance?: CopyProvenance | undefined;
    teamId: string;
    on: boolean;
}): Promise<MessageCheck> {
    const before = provenance?.check;
    const reasons: CheckReason[] = [];
    // A saved draft may come back without what it was written from, so what was found then still counts.
    if ((given !== undefined && statesUnknownNumber(given, draft)) || before?.reasons.includes("MADE_UP_NUMBER")) reasons.push("MADE_UP_NUMBER");
    if (hasPlaceholder(`${draft.subject ?? ""}\n${draft.body}`)) reasons.push("PLACEHOLDER");
    if (channel === "EMAIL") {
        const count = wordCount(draft.body);
        if (count < EMAIL_WORDS.min || count > EMAIL_WORDS.max) reasons.push("LENGTH");
    }
    const read = provenance?.critique === "passed" || provenance?.critique === "corrected";
    const failed = provenance?.critique === "unreviewed" && provenance.prompts.critique !== "none";
    if (on ? !read : failed) reasons.push("NO_EDITOR");

    let sure = before?.sure;
    if (!sure) {
        try {
            const judged = await judgeDraft(prospect, draft, teamId, { timeout: TIMEOUT_MS, retry: { maxRetries: on ? RETRIES : 0 } });
            sure = { inventsFact: percent(judged.inventsFact), readsAsPitch: percent(judged.readsAsPitch), hardAsk: percent(judged.hardAsk) };
        } catch (error) {
            console.warn("[MessageCheck] Jev did not answer", error instanceof Error ? error.message : String(error));
        }
    }
    if (sure) {
        if (sure.inventsFact > percent(NOUL_NO)) reasons.push("INVENTS_FACT");
        if (sure.readsAsPitch >= percent(NOUL_YES)) reasons.push("READS_AS_PITCH");
        if (sure.hardAsk >= percent(NOUL_YES)) reasons.push("ASKS_TOO_MUCH");
    }
    const verdict = reasons.length ? "HOLD" : sure ? "SEND" : "NO_ANSWER";
    return { v: 1, verdict, reasons: sure ? reasons : [...reasons, "NO_ANSWER"], ...(sure ? { sure } : {}) };
}

/** Why a person must read the message, in their words; empty when nothing was found. */
export function holdReason({ reasons, sure }: MessageCheck): string {
    const text: Record<CheckReason, string> = {
        MADE_UP_NUMBER: "It states a number or link that we do not have on file.",
        PLACEHOLDER: "It still shows a placeholder that was not filled in.",
        LENGTH: "It is too short or too long for an outreach email.",
        NO_EDITOR: "The AI editor did not review it.",
        INVENTS_FACT: `It may state a fact about them that we do not know (${sure?.inventsFact}% sure).`,
        READS_AS_PITCH: `It reads as a sales pitch (${sure?.readsAsPitch}% sure).`,
        ASKS_TOO_MUCH: `It asks too much of the reader (${sure?.hardAsk}% sure).`,
        NO_ANSWER: "The second AI check did not answer.",
    };
    return reasons.map((reason) => text[reason]).join(" ");
}
