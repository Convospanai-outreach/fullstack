import { bannedWordsMessage, type ReaderText } from "@/lib/ai/bannedPhrases";
import { loadBannedPhrases } from "@/lib/ai/teamVoice";

export { stepTexts, type ReaderText } from "@/lib/ai/bannedPhrases";

/**
 * Why copy cannot be published or switched on yet: it uses words from the team's never-use list. Null when it uses none.
 * The AI is told the list when it writes, but it can miss a word, and people edit the copy afterwards.
 */
export async function bannedWordsProblem(teamId: string, texts: ReaderText[]): Promise<string | null> {
    return bannedWordsMessage(await loadBannedPhrases(teamId), texts);
}
