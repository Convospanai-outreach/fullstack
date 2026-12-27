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
const SMALL_WORDS = new Set("a an the you your our we are is for can will with that this from have has get give offer include included".split(" "));

// The main words in order, with "*" for the guarantee and "|" for a denied one. Commas, "and" and "not" stay in, so the
// words on either side of them never read as one phrase.
function promiseWords(text: string): string[] {
    const marked = text.replace(NO_PROMISE, " | ").replace(new RegExp(PROMISE.source, "gi"), " * ").toLowerCase();
    return (marked.match(/[a-z]+|\d+|[,;:|*]/g) ?? []).filter((word) => !SMALL_WORDS.has(word)).map((word) => word.replace(/(?<=..)s$/, ""));
}

// True when the text promises something the context does not promise in the same words, right next to its own guarantee.
// Deliberately strict: a real guarantee in other words is dropped, because a made-up one is worse than a missing one.
function promisesMore(text: string, sourceContext: string): boolean {
    const said = text.replace(NO_PROMISE, " ");
    if (!PROMISE.test(said)) return false;
    // "..., and a money-back guarantee" is about its own part of the sentence. Any other form can cover all of it.
    const parts = said.split(/[,;:]\s|\s[-–—]\s|\b(?:and|but)\b/i).filter((part) => PROMISE.test(part));
    const promises = parts.every((part) => /guarantee(?:\s+included)?\W*$/i.test(part)) ? parts : [said];
    // The context can be JSON, so a quote or an escaped line break ends a sentence too.
    const given = sourceContext.split(/(?<=[.!?])\s+|\n|\\n|"/).filter((sentence) => PROMISE.test(sentence)).map(promiseWords);

    return !promises.every((promise) => {
        const thing = promiseWords(promise).join(" ").replace(/\*/g, " ").trim().replace(/^[,;: ]+|[,;: ]+$/g, "").split(/\s+/).filter(Boolean);
        return thing.length > 0 && given.some((words) => words.some((word, at) => {
            if (word !== "*") return false;
            const rest = words.filter((_, i) => i !== at);
            // The same run of words, touching the guarantee.
            return rest.some((_, from) => from <= at && at <= from + thing.length && thing.every((w, i) => rest[from + i] === w));
        }));
    });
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

