import { bannedPhrasesIn } from "@/lib/ai/bannedPhrases";
import { loadBannedPhrases } from "@/lib/ai/teamVoice";

/** One text a reader will see. `where` names it when there are several ("message 2"). */
export type ReaderText = { where?: string; text: string };

/**
 * Why copy cannot be published or switched on yet: it uses words from the team's never-use list. Null when it uses none.
 * The AI is told the list when it writes, but it can miss a word, and people edit the copy afterwards.
 */
export async function bannedWordsProblem(teamId: string, texts: ReaderText[]): Promise<string | null> {
    const phrases = await loadBannedPhrases(teamId);
    if (!phrases.length) return null;
    const found = texts.flatMap(({ where, text }) => {
        const used = bannedPhrasesIn(text, phrases).map((phrase) => `"${phrase}"`).join(", ");
        return used ? [where ? `${where}: ${used}` : used] : [];
    });
    if (!found.length) return null;
    return `This uses words your team never uses (${[...new Set(found)].join("; ")}). Change the text, or the list in Settings > AI agent, then try again.`;
}

/** The messages of a sequence, in order. Pass its active steps by step order. */
export function stepTexts(steps: { subject?: string | null; body?: string | null }[]): ReaderText[] {
    return steps
        .map((step) => [step.subject, step.body].filter(Boolean).join("\n"))
        .filter((text) => text.trim())
        .map((text, i) => ({ where: `message ${i + 1}`, text }));
}
