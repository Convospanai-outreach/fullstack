// LinkedIn rejects or cuts text over its limits: 200 characters for a connection note and
// a practical 600 for the follow-ups the prompts ask for. Model output that runs over is
// trimmed here at a sentence end, or else a word boundary, so a note never ends mid-word.
// Premium accounts allow 300 for a note, Basic (free) ones 200; the account type is not known,
// so every note is held to 200.
import { clampGeneratedText } from "../aiInputGuardrails";

export type LinkedinKind = "connect" | "followUp";

export const LINKEDIN_LIMITS: Readonly<Record<LinkedinKind, number>> = { connect: 200, followUp: 600 };

// A sentence end is only worth cutting at if it keeps most of the text.
const MIN_KEPT_SHARE = 0.5;

// A period after one of these is not a sentence end ("Dr. Rao", "e.g. this").
const ABBREVIATION = /(?:^|\s)(?:dr|mr|mrs|ms|prof|st|jr|sr|inc|ltd|co|vs|etc|e\.g|i\.e)$/i;

export function fitLinkedinText(text: string, kind: LinkedinKind): string {
    const limit = LINKEDIN_LIMITS[kind];
    const normalized = clampGeneratedText(text, Number.MAX_SAFE_INTEGER);
    if (normalized.length <= limit) return normalized;

    const head = normalized.slice(0, limit + 1);
    const minKept = Math.floor(limit * MIN_KEPT_SHARE);

    let sentenceEnd = -1;
    for (const match of head.matchAll(/[.!?](?=\s|$)/g)) {
        if (match.index! + 1 <= limit && !ABBREVIATION.test(head.slice(0, match.index!))) sentenceEnd = match.index! + 1;
    }
    if (sentenceEnd >= minKept) return normalized.slice(0, sentenceEnd).trim();

    const space = head.lastIndexOf(" ");
    if (space > 0) return normalized.slice(0, space).replace(/[\s,;:\-–—]+$/, "");
    return normalized.slice(0, limit);
}
