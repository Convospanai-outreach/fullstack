export type GuardrailSeverity = "warning" | "block";

export interface GuardrailIssue {
    code: "APPEASEMENT" | "ABSOLUTE_CLAIM" | "UNGROUNDED_NUMERIC" | "UNGROUNDED_REFERENCE" | "UNGROUNDED_ENTITY";
    severity: GuardrailSeverity;
    detail: string;
}

export interface GuardrailOptions {
    sourceContext?: string;
    strictGrounding?: boolean;
}

export interface GuardrailResult {
    text: string;
    issues: GuardrailIssue[];
}

const APPEASEMENT_PATTERNS: RegExp[] = [
    /\b(you(?:'re| are)\s+(absolutely|totally|completely)\s+right)\b/gi,
    /\b(i\s+fully\s+agree\s+with\s+you)\b/gi,
    /\b(great\s+point,\s+you(?:'re| are)\s+right)\b/gi,
    /\b(you're\s+a\s+genius)\b/gi,
    /\b(perfect,\s+i(?:'ll| will)\s+do\s+exactly\s+that)\b/gi
];

// "likely" fits where these stand ("you will definitely see it"). "always" and "never" are not here: swapping them turns
// a sentence around ("Never miss a call"), and they rarely promise an outcome.
const CERTAINTY_PATTERN = /\b(definitely|certainly|undoubtedly)\b/gi;

// A promised outcome. No word can stand in for it, so the sentence goes, unless the team promises the same thing or it says no.
const PROMISE = /\b(?:100%\s*)?guarantee(?:d|s|ing)?\b|\b100%\s*(?:certain|sure)\b/i;
// "can't guarantee", "do not offer any guarantees", "cannot be guaranteed". Only these words may stand in between:
// "No downtime guaranteed" is a promise.
const NO_PROMISE = new RegExp(`(?:\\b(?:no|not|never|cannot)|n['’]t)(?:\\s+(?:an?|any|be|offer|make|give|provide|you|our))*\\s+(?:${PROMISE.source})`, "gi");
// "We guarantee setup, not results": what follows is left out of the guarantee.
const LEFT_OUT = /\b(?:not|never|except|excluding|without)\b/i;
const SMALL_WORDS = new Set("the and you your our are for can will with that this from have has get offer include included".split(" "));

// What each promise in the text is about, as its main words: "We guarantee 10 meetings" gives ["10", "meeting"].
function promisedThings(text: string): string[][] {
    const words = (part: string) => (part.replace(new RegExp(PROMISE.source, "gi"), " ").toLowerCase().match(/\d+|[a-z]{3,}/g) ?? [])
        .filter((word) => !SMALL_WORDS.has(word)).map((word) => word.replace(/s$/, ""));
    // The context can be JSON, so a quote or an escaped line break ends a sentence too.
    return text.split(/(?<=[.!?])\s+|\n|\\n|"/).flatMap((sentence) => sentence.split(/[;:]\s|\s[-–—]\s|\b(?:but|yet|because|so)\b/i).flatMap((part) => {
        const pieces = part.split(/,\s|\b(?:and|or)\b/i).map((piece) => {
            const said = piece.replace(NO_PROMISE, " ");
            const rest = PROMISE.test(said.split(LEFT_OUT)[0]!) ? said.split(LEFT_OUT)[0]! : said;
            return { rest, words: words(rest), listed: said === piece && !PROMISE.test(piece) && !LEFT_OUT.test(piece) && !/\bno\b/i.test(piece) && words(piece).length <= 2 };
        });
        return pieces.flatMap(({ rest, words: own }, i) => {
            if (!PROMISE.test(rest)) return [];
            // One guarantee can cover a list: "we guarantee setup and support", "setup and support guaranteed".
            const [step, start] = /guaranteed\W*$/i.test(rest) ? [-1, i - 1] : /guarantee\w*\W+\w/i.test(rest) ? [1, i + 1] : [0, -1];
            const thing = [...own];
            for (let j = start; step !== 0 && pieces[j]?.listed; j += step) thing.push(...pieces[j]!.words);
            // "10 meetings a month, guaranteed": the piece names nothing, so the sentence does.
            return [thing.length > 0 ? thing : words(sentence)];
        });
    }));
}

// True when the text promises something that no promise in the context covers: most of its words must be there.
function promisesMore(text: string, sourceContext: string): boolean {
    const promised = promisedThings(text);
    if (promised.length === 0) return false;
    const given = promisedThings(sourceContext);
    return promised.some((thing) => !given.some((source) => thing.filter((word) => source.includes(word)).length * 2 > thing.length));
}

const UNGROUNDED_REFERENCE_PATTERNS: RegExp[] = [
    /\baccording to our data\b/gi,
    /\bour internal benchmarks show\b/gi,
    /\bresearch confirms\b/gi
];

const NUMBER_PATTERN = /(?:\$?\d[\d,]*(?:\.\d+)?%?)/g;

function normalizeNumberToken(value: string): string {
    return value.replace(/[$,%\s,]/g, "").trim().toLowerCase();
}

// URLs (with or without a scheme, when they have a path) and email addresses are concrete claims a model can invent. Names are not checked: a
// capitalised word is too often a greeting or product name for the check to be precise.
const ENTITY_PATTERN = /https?:\/\/[^\s)<>"']+|\b(?:[a-z0-9-]+\.)+[a-z]{2,}\/[^\s)<>"']*|[\w.+-]+@[\w-]+(?:\.[\w-]+)+/gi;

function normalizeEntityToken(value: string): string {
    return value.replace(/[.,;:!?]+$/, "").toLowerCase();
}

function getContextEntitySet(sourceContext: string): Set<string> {
    const matches = sourceContext.match(ENTITY_PATTERN) || [];
    return new Set(matches.map(normalizeEntityToken));
}

function getContextNumberSet(sourceContext: string): Set<string> {
    const matches = sourceContext.match(NUMBER_PATTERN) || [];
    return new Set(matches.map(normalizeNumberToken));
}

// The patterns are global (for replace), so test() keeps lastIndex between calls; reset it so a
// match in one sentence cannot hide the same claim in the next.
function matches(pattern: RegExp, text: string): boolean {
    pattern.lastIndex = 0;
    return pattern.test(text);
}

function sanitizeSentence(
    sentence: string,
    options: GuardrailOptions,
    contextNumbers: Set<string>,
    contextEntities: Set<string>,
    issues: GuardrailIssue[]
): string {
    let next = sentence;

    for (const pattern of APPEASEMENT_PATTERNS) {
        if (matches(pattern, next)) {
            issues.push({
                code: "APPEASEMENT",
                severity: "warning",
                detail: "Removed appeasing language to keep output objective."
            });
            next = next.replace(pattern, "I understand the request");
        }
    }

    if (matches(CERTAINTY_PATTERN, next)) {
        issues.push({
            code: "ABSOLUTE_CLAIM",
            severity: "warning",
            detail: "Softened certainty language to avoid over-promising."
        });
        next = next.replace(CERTAINTY_PATTERN, "likely");
    }

    if (promisesMore(next, options.sourceContext ?? "")) {
        issues.push({
            code: "ABSOLUTE_CLAIM",
            severity: "warning",
            detail: "Removed a promised outcome that is not in the provided context."
        });
        next = "";
    }

    for (const pattern of UNGROUNDED_REFERENCE_PATTERNS) {
        if (matches(pattern, next)) {
            issues.push({
                code: "UNGROUNDED_REFERENCE",
                severity: "block",
                detail: "Removed ungrounded reference claim."
            });
            next = "";
        }
    }

    if (options.strictGrounding) {
        const sentenceNumbers = (next.replace(NO_PROMISE, " ").match(NUMBER_PATTERN) || []).map(normalizeNumberToken);
        if (sentenceNumbers.some((token) => token.length > 0 && !contextNumbers.has(token))) {
            issues.push({
                code: "UNGROUNDED_NUMERIC",
                severity: "block",
                detail: "Removed numeric claim not present in the provided context."
            });
            next = "";
        }
    }

    if (options.strictGrounding && next) {
        const entities = (next.match(ENTITY_PATTERN) || []).map(normalizeEntityToken);
        if (entities.some((token) => !contextEntities.has(token))) {
            issues.push({
                code: "UNGROUNDED_ENTITY",
                severity: "block",
                detail: "Removed URL or email address not present in the provided context."
            });
            next = "";
        }
    }

    return next.trim();
}

function sanitizeText(rawText: string, options: GuardrailOptions, issues: GuardrailIssue[]): string {
    const sourceContext = options.sourceContext || "";
    const strictGrounding = options.strictGrounding ?? true;
    const contextNumbers = getContextNumberSet(sourceContext);
    const contextEntities = getContextEntitySet(sourceContext);

    const sentences = rawText
        .split(/(?<=[.!?])\s+/)
        .map((sentence) => sanitizeSentence(sentence, { sourceContext, strictGrounding }, contextNumbers, contextEntities, issues))
        .filter((sentence) => sentence.length > 0);

    return sentences.join(" ").trim();
}

// For text with paragraphs (an email body). enforceAgentOutputGuardrails joins everything into
// one line and substitutes an "I do not have enough grounded evidence" sentence when nothing is
// left; this keeps the line breaks and simply drops a line that is removed entirely, so the
// result can be empty.
export function enforceMultilineGuardrails(
    rawText: string,
    options: GuardrailOptions = {}
): GuardrailResult {
    const issues: GuardrailIssue[] = [];
    const lines = rawText.split("\n").flatMap((line) => (line.trim() ? sanitizeText(line, options, issues) || [] : ""));
    return { text: lines.join("\n").replace(/\n{3,}/g, "\n\n").trim(), issues };
}

export function enforceAgentOutputGuardrails(
    rawText: string,
    options: GuardrailOptions = {}
): GuardrailResult {
    const issues: GuardrailIssue[] = [];
    const cleaned = sanitizeText(rawText, options, issues);
    if (cleaned.length > 0) {
        return { text: cleaned, issues };
    }

    return {
        text: "I do not have enough grounded evidence in the provided context to make that claim.",
        issues
    };
}

export function sanitizeStructuredOutput<T>(
    value: T,
    options: GuardrailOptions = {}
): T {
    if (typeof value === "string") {
        return enforceAgentOutputGuardrails(value, options).text as T;
    }

    if (Array.isArray(value)) {
        return value.map((entry) => sanitizeStructuredOutput(entry, options)) as T;
    }

    if (value && typeof value === "object") {
        const next: Record<string, any> = {};
        for (const [key, entry] of Object.entries(value as Record<string, any>)) {
            next[key] = sanitizeStructuredOutput(entry, options);
        }
        return next as T;
    }

    return value;
}

export function getAgentGuardrailPrefix(): string {
    return `
Agent Safety Rules (mandatory):
1) Grounding first: only state facts present in provided context or user input.
2) If data is missing, explicitly say it is unknown and ask for evidence.
3) No hallucinated metrics, dates, references, customer names, or benchmarks.
4) No appeasement language; remain objective and evidence-focused.
5) No guaranteed outcomes or absolute certainty claims.
`.trim();
}

