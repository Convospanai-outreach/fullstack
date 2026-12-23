// Job titles as a function ("facility", "procurement") and a level, so "Head of Facilities" and
// "Facility Head" are one title and "Assistant to the CTO" is not a CTO. Pure: no database import.
// Used by icpFit.ts (the fit score) and leadCheck.ts (the lead check).

/**
 * match: this is the title asked for, or one above it in the same function.
 * close: the right function but one level down, only part of the function, someone whose function often includes it
 * (the COO for a facility head), or the person above everyone.
 * unclear: the title does not say enough ("Sr. Manager", or only words we do not know).
 * other: another function, or far below.
 */
export type TitleFit = "match" | "close" | "unclear" | "other";

/** The words of a text, lower case and without accents. */
export const words = (text: string): string[] =>
    text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);

/** Where the phrase's words stand together, as whole words, in the text; -1 when they do not. */
function phraseAt(text: string[], phrase: string[]): number {
    if (!phrase.length) return -1;
    for (let i = 0; i + phrase.length <= text.length; i++) {
        if (phrase.every((w, j) => text[i + j] === w)) return i;
    }
    return -1;
}

/** "CTO" is in "CTO & Co-founder", not in "Director". */
export const hasPhrase = (text: string, phrase: string): boolean => phraseAt(words(text), words(phrase)) >= 0;

// Several words that mean one thing, rewritten in this order before a title is read word by word.
const REWRITES: [RegExp, string][] = [
    [/\bproduct owner\b/g, "product specialist"],
    [/\b(chief executive officer|chief executive|managing director|co founder|cofounder|founder|owner|proprietor|chair(man|person|woman)|cmd)\b/g, "ceo"],
    [/\bvice president\b/g, "vp"],
    [/\b(?<!executive )(assistant|associate|asst|deputy|dy) vp\b/g, "avp"], // still a head; "executive assistant" is not
    [/\bpresident\b/g, "ceo"],
    [/\b(information|cyber|it) security\b|\binfosec\b/g, "cybersecurity"],
    [/\bchief information officer\b/g, "cio"],
    [/\b(c suite|c level)\b/g, "cxo"],
    [/\bchief ((?:\S+ ){0,4}?)officer\b/g, "cxo $1"],
    [/\bgeneral manager\b/g, "gm"],
    [/\bagm\b/g, "assistant gm"],
    [/\bdgm\b/g, "deputy gm"],
    [/\bin charge\b/g, "incharge"],
    [/\bhuman (resources|resource|capital)\b/g, "hr"],
    [/\binformation (technology|systems)\b/g, "it"],
    [/\bsupply chain\b/g, "logistics"],
    [/\bbusiness development\b|\blead generation\b|\b(key|strategic) accounts?\b/g, "sales"],
    [/\bcorporate real estate\b|\bsoft services\b/g, "facility"],
    [/\b(vendor|category) management\b/g, "procurement"],
    [/\baccount (manager|executive|director|management|head)\b/g, "sales $1"], // "Accounts Manager" is finance
];

const list = (text: string) => text.split(" ");
const table = <T>(rows: [T, string][]): Map<string, T> => new Map(rows.flatMap(([value, text]) => list(text).map((w) => [w, value] as [string, T])));

const LEVELS = table<number>([
    [1, "executive officer associate coordinator specialist analyst engineer developer programmer technician representative rep trainee intern apprentice clerk operator administrator assistant accountant buyer recruiter"],
    [2, "manager mgr lead leader supervisor superintendent incharge controller"],
    [3, "head director chief vp svp evp avp gm"],
    [4, "cxo ceo cfo cto coo cmo cio ciso chro cro cpo cso cdo"],
]);

const BOSS = "top boss";
const CONCEPTS = table<string>([
    [BOSS, "ceo"],
    ["facility", "facility facilities workplace premises fm ifm estates"],
    ["procurement", "procurement purchase purchases purchasing sourcing buyer buying"],
    ["admin", "admin administration administrative"],
    ["operations", "operations operation operational ops coo"],
    ["finance", "finance financial accounts accounting accountant treasury controller cfo"],
    ["hr", "hr hrbp people talent recruitment recruiting recruiter chro"],
    ["technology", "technology technologies technical tech software engineering engineer developer programmer cto"],
    ["it", "it cio"],
    ["cybersecurity", "cybersecurity ciso"],
    ["security", "security"],
    ["safety", "safety ehs hse"],
    ["marketing", "marketing marketer brand branding cmo"],
    ["sales", "sales revenue cro"],
    ["logistics", "logistics logistic"],
    ["legal", "legal counsel lawyer attorney"],
    ["quality", "quality qa qc"],
    ["product", "product products"],
    ["maintenance", "maintenance"],
]);
const KNOWN = new Set(CONCEPTS.values());

/** Who often runs a function without having it in the title. A head of these may be the right person, so a person looks. */
const OFTEN_UNDER: Record<string, string[]> = {
    facility: ["admin", "operations"],
    procurement: ["logistics", "operations"],
    admin: ["hr", "operations"],
    maintenance: ["facility", "operations"],
    security: ["facility", "admin"],
};

// Words that say nothing about the function. The level words that do (engineer, accountant) are in both tables.
const FILLER = new Set(list(
    "of the and for in a an on co sr senior jr junior regional area zonal zone national international global country group corporate division divisional unit team department dept management interim acting independent joint deputy secretary ea pa",
));
const DEMOTES = new Set(list("assistant associate deputy asst dy"));

interface Title {
    words: string[];
    concepts: Set<string>;
    /** 1 staff, 2 manager, 3 head or director, 4 chief. */
    level: number | undefined;
    assistant: boolean;
}

/** What follows "to" or "at" is another person's title or the employer: "EA to MD", "Manager at Acme". */
const own = (title: string) => title.replace(/(?:\s+to\s+(?!(?:market|pay|cash|report)\b)|\s+at\s|\s*@)[^,|/;]*/gi, " ");

function readTitle(text: string): Title {
    const said = words(own(text));
    let joined = said.join(" ");
    for (const [from, to] of REWRITES) joined = joined.replace(from, to);
    if (joined === "md") joined = "ceo";
    const read = joined.split(" ").filter(Boolean);
    const concepts = new Set<string>();
    let level: number | undefined;
    let demoted = false;
    let assistant = false;
    read.forEach((word, i) => {
        const rank = LEVELS.get(word);
        if (rank !== undefined) level = Math.max(level ?? 0, Math.max(1, rank - (demoted && rank > 1 ? 1 : 0)));
        const levelFollows = read.slice(i + 1).some((next) => LEVELS.has(next));
        if (["assistant", "secretary", "ea", "pa"].includes(word) && !levelFollows && !(word === "secretary" && read[i - 1] === "company")) assistant = true;
        if (DEMOTES.has(word)) demoted = true;
        const concept = CONCEPTS.get(word) ?? (rank === undefined && !DEMOTES.has(word) && !FILLER.has(word) ? word.replace(/(.{3})s$/, "$1") : undefined);
        if (concept) concepts.add(concept);
    });
    return { words: said, concepts, level, assistant };
}

const knownIn = (title: Title) => [...title.concepts].some((c) => KNOWN.has(c));

/** Whether the title or department has any word that could be a function, known to us or not. */
export function namesFunction(said: { title?: string; department?: string }): boolean {
    return readTitle(said.title ?? "").concepts.size > 0 || readTitle(said.department ?? "").concepts.size > 0;
}

function holdsPhrase(said: Title, wanted: Title): boolean {
    const at = phraseAt(said.words, wanted.words);
    const before = said.words[at - 1];
    return at >= 0 && !(before && (before === "vice" || DEMOTES.has(before)));
}

function compare(wanted: Title, said: Title, seniority: Title): TitleFit {
    if (wanted.assistant !== said.assistant) return "other";
    if (holdsPhrase(said, wanted) || holdsPhrase(seniority, wanted)) return "match";
    const gap = wanted.level !== undefined && said.level !== undefined ? wanted.level - said.level : 0;
    if (gap > 1) return "other";
    const levelMet = gap <= 0 && (wanted.level === undefined || said.level !== undefined);
    if (!wanted.concepts.size) return wanted.level === undefined || said.level === undefined ? "unclear" : levelMet ? "match" : "close";
    const shared = [...wanted.concepts].filter((c) => said.concepts.has(c)).length;
    if (shared === wanted.concepts.size && levelMet) return "match";
    if (shared || said.concepts.has(BOSS)) return "close";
    if (levelMet && (said.level ?? 0) >= 3 && [...wanted.concepts].some((c) => OFTEN_UNDER[c]?.some((over) => said.concepts.has(over)))) return "close";
    return knownIn(said) ? "other" : "unclear";
}

const ORDER: TitleFit[] = ["match", "close", "unclear", "other"];

/** How well a person's title answers any of the titles asked for; the best one counts. */
export function titleFit(wanted: string[], said: { title?: string; seniority?: string; department?: string }): TitleFit {
    const title = readTitle(said.title ?? "");
    const seniority = readTitle(said.seniority ?? "");
    const department = readTitle(said.department ?? "");
    if (!knownIn(title)) for (const c of department.concepts) title.concepts.add(c);
    title.level ??= seniority.level;
    const found = wanted.map((w) => compare(readTitle(w), title, seniority));
    const best = ORDER.find((fit) => found.includes(fit)) ?? "unclear";
    // A seniority alone ("Director") cannot rule out a fuller title.
    return best === "other" && !title.words.length && !title.concepts.size ? "unclear" : best;
}

const clip = (text: string) => (text.length > 60 ? `${text.slice(0, 60)}…` : text);

/**
 * The titles in a list or a text, one by one: "Facility Head/Purchase Head" is two. A level on its own
 * would match everybody at that level, so it is joined to the function after its comma ("Director,
 * Procurement") or left out when the title beside its slash is fuller ("VP/Director of Sales").
 */
export function titleList(value: unknown, max = 20): string[] {
    const entries = (Array.isArray(value) ? value : [value]).filter((v): v is string => typeof v === "string");
    const levelOnly = (piece: string) => { const t = readTitle(piece); return t.level !== undefined && !t.concepts.size; };
    const functionOnly = (piece: string) => { const t = readTitle(piece); return t.level === undefined && t.concepts.size > 0; };
    const found = new Map<string, string>();
    for (const entry of entries) {
        for (const part of entry.split(/[;\n]|\s+or\s+/i)) {
            const pieces: string[] = [];
            for (const piece of part.split(",").map((p) => p.trim()).filter(Boolean)) {
                const last = pieces[pieces.length - 1];
                if (last !== undefined && levelOnly(last) && functionOnly(piece)) pieces[pieces.length - 1] = `${last} ${piece}`;
                else pieces.push(piece);
            }
            for (const piece of pieces) {
                const split = piece.split(/[/|]/).map((p) => p.trim()).filter(Boolean);
                const fuller = split.some((p) => readTitle(p).concepts.size > 0);
                for (const title of split) {
                    if (split.length > 1 && fuller && levelOnly(title)) continue;
                    const key = title.toLowerCase();
                    if (!found.has(key)) found.set(key, clip(title));
                }
            }
        }
    }
    return [...found.values()].slice(0, max);
}
