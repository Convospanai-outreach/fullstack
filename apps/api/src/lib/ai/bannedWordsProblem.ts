import { bannedPhrasesIn } from "@/lib/ai/bannedPhrases";
import { loadBannedPhrases } from "@/lib/ai/teamVoice";

/** What a reader will see: plain text, HTML, or both. `where` names it when there are several ("message 2"). */
export type ReaderText = { where?: string; text?: string | null; html?: string | null };

// Steps whose body is a rule or a note for the team, not a message.
const SENDS_NOTHING = new Set(["condition", "delay", "manual_review"]);

// The search reads HTML, so plain text is escaped first: "<cheap>" in a caption is shown as written.
const asHtml = (text: string) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;");

/**
 * Why copy cannot be published or switched on yet: it uses words from the team's never-use list. Null when it uses none.
 * The AI is told the list when it writes, but it can miss a word, and people edit the copy afterwards.
 */
export async function bannedWordsProblem(teamId: string, texts: ReaderText[]): Promise<string | null> {
    const phrases = await loadBannedPhrases(teamId);
    if (!phrases.length) return null;
    const found = texts.flatMap(({ where, text, html }) => {
        const words = [...bannedPhrasesIn(asHtml(text ?? ""), phrases), ...bannedPhrasesIn(html ?? "", phrases)];
        const used = [...new Set(words)].map((phrase) => `"${phrase}"`).join(", ");
        return used ? [where ? `${where}: ${used}` : used] : [];
    });
    if (!found.length) return null;
    return `This uses words your team never uses (${[...new Set(found)].join("; ")}). Change the text, or the list in Settings > AI agent, then try again.`;
}

/** The messages of a sequence, in order. Pass its active steps by step order. */
export function stepTexts(steps: { stepType: string; subject?: string | null; body?: string | null }[]): ReaderText[] {
    return steps
        .filter((step) => !SENDS_NOTHING.has(step.stepType.trim().toLowerCase().replace(/-/g, "_")))
        .map((step, i) => ({ where: `message ${i + 1}`, text: step.subject, html: step.body }));
}
