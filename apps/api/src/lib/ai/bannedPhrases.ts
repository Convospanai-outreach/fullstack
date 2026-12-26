const FORBIDS = /^(?:please\s+)?(?:never|avoid|no|not|do\s+not|don['’]?t|stop|ban(?:ned)?)\s/i;
const RECOMMENDS = /\binstead\b|\brather\b|,\s*(?:say|use|write)\b/i;
const QUOTED = /"([^"]+)"|“([^”]+)”|‘([^’]+)’|(?<![\p{L}\p{N}])'([^']+)'(?![\p{L}\p{N}])/gu;
const MAX_LIST_WORDS = 3;

/**
 * The phrases in the "never mention" setting that can be searched for: short list items, and words quoted in a sentence
 * that forbids them. The setting is free text, so anything else ("Never mention pricing in the first email") is an
 * instruction only the writer can follow.
 */
export function bannedPhrases(setting: string): string[] {
    const phrases: string[] = [];
    for (const sentence of setting.split(/[\n;]|(?<=[.!?])\s+/)) {
        const line = sentence.trim().replace(/^[-*•]\s*/, "").replace(/[.!?]+$/, "");
        const quoted = [...line.matchAll(QUOTED)].map((m) => m.slice(1).find(Boolean)!.trim());
        if (FORBIDS.test(line)) {
            if (!RECOMMENDS.test(line)) phrases.push(...quoted);
        } else if (!quoted.length) {
            phrases.push(...line.split(",").map((item) => item.trim()).filter((item) => item && item.split(/\s+/).length <= MAX_LIST_WORDS));
        } else if (line.replace(QUOTED, "").replace(/[\s,]/g, "") === "") {
            phrases.push(...quoted);
        }
    }
    // A blank phrase would match ordinary punctuation.
    return [...new Set(phrases)].filter(Boolean);
}

/** The banned phrases a text uses: whole words, any case. */
export function bannedPhrasesIn(copy: string, phrases: string[]): string[] {
    const plain = copy.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ");
    return phrases.filter((phrase) => {
        const escaped = phrase.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/\s+/g, " ");
        return new RegExp(`(?<![\\p{L}\\p{N}])${escaped}(?![\\p{L}\\p{N}])`, "iu").test(plain);
    });
}
