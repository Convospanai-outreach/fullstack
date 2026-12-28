const FORBIDS = /^(?:please\s+)?(?:never|avoid|no|not|do\s+not|don['’]?t|stop|ban(?:ned)?)\s/i;
// These also open a phrase ("no worries"), so a list of them is searched for word by word.
const OPENS_PHRASE = /^(?:no|not|stop)\s/i;
const RECOMMENDS = /\binstead\b|\brather\b|,\s*(?:say|use|write)\b/i;
// A quote right after a letter or digit is an apostrophe or an inch mark (5"), not the start of a quote.
const QUOTED = /(?<![\p{L}\p{N}])"([^"]+)"|“([^”]+)”|‘([^’]+)’|(?<![\p{L}\p{N}])'([^']+)'(?![\p{L}\p{N}])/gu;
const MAX_LIST_WORDS = 3;
// Stands in for a quoted item while the setting is split into sentences and items.
const QUOTE_MARK = "\uE000";
const QUOTED_ITEM = /^[\s\uE000]+$/;
// Commas, and an "and" or "or" next to a quoted item: elsewhere those can be part of the phrase.
const ITEM_BREAK = /,|\s+(?:and|or)\s+(?=\uE000)|(?<=\uE000)\s+(?:and|or)\s+/i;
const PRESCRIBES = /^(?:please\s+)?(?:say|use|write)\s/i;

// Tags that do not break a word: "<b>syn</b>ergy" reads as "synergy". Any other tag separates words.
const INLINE_TAG = /^<(?:!--|\/?(?:a|abbr|b|big|code|em|font|i|ins|mark|s|small|span|strong|sub|sup|u|wbr)[\s/>])/i;
const ENTITIES: Record<string, string> = { nbsp: " ", amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", shy: "", lsquo: "‘", rsquo: "’", ldquo: "“", rdquo: "”", ndash: "–", mdash: "—" };
const INVISIBLE = /[\u00AD\u200B-\u200D\u2060\uFEFF]/g;

/**
 * The phrases in the "never mention" setting that can be searched for: short list items, and words quoted in a sentence
 * that forbids them. The setting is free text, so anything else ("Never mention pricing in the first email") is an
 * instruction only the writer can follow.
 */
export function bannedPhrases(setting: string): string[] {
    const phrases: string[] = [];
    const sentences = setting.replace(INVISIBLE, "").split("\n").flatMap((row) => {
        const quotes = [...row.matchAll(QUOTED)].map((m) => m.slice(1).find(Boolean)!.trim());
        return row.replace(QUOTED, QUOTE_MARK).split(/;|(?<=[.!?])\s+/)
            .map((sentence) => ({ sentence, quoted: quotes.splice(0, sentence.split(QUOTE_MARK).length - 1) }));
    });
    for (const { sentence, quoted } of sentences) {
        const line = sentence.trim().replace(/^[-*•]\s*/, "").replace(/[.!?]+$/, "");
        const items = line.split(ITEM_BREAK).map((item) => item.trim()).filter(Boolean);
        // In "No emojis, please" the last word is a courtesy, not a banned word.
        const plain = items.filter((item) => !item.includes(QUOTE_MARK) && !(OPENS_PHRASE.test(line) && /^please$/i.test(item)));
        // An item with words around a quote is a sentence.
        const isList = items.every((item) => !item.includes(QUOTE_MARK) || QUOTED_ITEM.test(item));
        if (FORBIDS.test(line) && !(isList && OPENS_PHRASE.test(line))) {
            if (!RECOMMENDS.test(line)) phrases.push(...quoted);
            continue;
        }
        // "Use workspace or "hub"" quotes a word the team wants.
        if (quoted.length && PRESCRIBES.test(line)) continue;
        if (isList) {
            phrases.push(...quoted, ...plain.filter((item) => item.split(/\s+/).length <= MAX_LIST_WORDS));
        }
    }
    // A blank phrase would match ordinary punctuation.
    return [...new Set(phrases)].filter(Boolean);
}

function decodeEntity(entity: string, name: string): string {
    if (!name.startsWith("#")) return ENTITIES[name.toLowerCase()] ?? entity;
    const code = /^#x/i.test(name) ? parseInt(name.slice(2), 16) : Number(name.slice(1));
    return code <= 0x10ffff ? String.fromCodePoint(code) : entity;
}

// Each tag, from "<" to the next ">", replaced. Not a regular expression: one is slow on a long run of "<" with no ">".
function replaceTags(copy: string, replacement: (tag: string) => string): string {
    const parts = copy.split(">");
    const rest = parts.pop()!;
    return parts.map((part) => {
        const at = part.indexOf("<");
        return at < 0 ? `${part}>` : part.slice(0, at) + replacement(`${part.slice(at)}>`);
    }).join("") + rest;
}

/** A text or HTML body as its reader sees it, on one line. Only for searching: it is not safe to render. */
function visibleText(copy: string): string {
    // An inline tag becomes a zero-width space, which INVISIBLE then drops.
    return replaceTags(copy, (tag) => (INLINE_TAG.test(tag) ? "\u200B" : " "))
        .replace(/&(#x[\da-f]+|#\d+|[a-z]+);/gi, decodeEntity)
        .replace(INVISIBLE, "")
        .replace(/\s+/g, " ");
}

/** The banned phrases a text uses: whole words, any case. */
export function bannedPhrasesIn(copy: string, phrases: string[]): string[] {
    const plain = visibleText(copy);
    return phrases.filter((phrase) => {
        const escaped = phrase.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/\s+/g, " ");
        return new RegExp(`(?<![\\p{L}\\p{N}])${escaped}(?![\\p{L}\\p{N}])`, "iu").test(plain);
    });
}

/** What a reader will see: plain text, HTML, or both. `where` names it when there are several ("message 2"). */
export type ReaderText = { where?: string; text?: string | null | undefined; html?: string | null | undefined };

// Steps whose body is a rule or a note for the team, not a message.
const SENDS_NOTHING = new Set(["condition", "delay", "manual_review"]);

// The search reads HTML, so plain text is escaped first: "<cheap>" in a caption is shown as written.
const asHtml = (text: string) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;");

/** Why copy cannot be published or switched on yet: it uses words from the team's never-use list. Null when it uses none. */
export function bannedWordsMessage(phrases: string[], texts: ReaderText[]): string | null {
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
export function stepTexts(steps: { stepType: string; subject?: string | null | undefined; body?: string | null | undefined }[]): ReaderText[] {
    return steps
        .filter((step) => !SENDS_NOTHING.has(step.stepType.trim().toLowerCase().replace(/-/g, "_")))
        .map((step, i) => ({ where: `message ${i + 1}`, text: step.subject, html: step.body }));
}
