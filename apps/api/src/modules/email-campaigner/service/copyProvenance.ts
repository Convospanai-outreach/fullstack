import { promptRef } from "@/lib/promptRegistry";

// Which prompt versions and copy settings wrote an email, saved with the Email row so a reply or a
// positive outcome can be tied back to what produced it. Ids, versions, switches and counts only:
// never text, so nothing about a prospect or the private playbook ends up here.

// Provenance name for the Jev draft screen (draftScreen.ts). Bump the version when its questions or
// thresholds change.
export const JEV_SCREEN_REF = "jev.screen@v1";

export type CheckReason = "MADE_UP_NUMBER" | "PLACEHOLDER" | "LENGTH" | "NO_EDITOR" | "INVENTS_FACT" | "READS_AS_PITCH" | "ASKS_TOO_MUCH" | "NO_ANSWER";

// What the last check said about the text as written (messageCheck.ts). The verdict is saved whether or not the
// team lets it hold messages (OrganizationPolicy.checksMessages).
export interface MessageCheck {
    v: 1;
    // NO_ANSWER: nothing was wrong as far as we could see, but Jev did not answer.
    verdict: "SEND" | "HOLD" | "NO_ANSWER";
    reasons: CheckReason[];
    // Percentages from Jev; missing when it did not answer.
    sure?: { inventsFact: number; readsAsPitch: number; hardAsk: number };
    // A person approved the message after the check.
    approved?: true;
}

export interface CopyProvenance {
    v: 1;
    // "A" is the composer; "legacy" is the older single-prompt email draft path; "linkedin" is a LinkedIn
    // connection note or follow-up. Only the composer has context; a critic runs only where noted.
    node: "A" | "legacy" | "linkedin";
    prompts: { draft: string; system: string; critique: string };
    flags: { retrieval: boolean; brief: boolean; rubricCritic: boolean };
    // How much extra context the draft prompt actually received.
    context: { playbook: number; examples: number; brief: boolean };
    // passed: the critic accepted it. corrected: the critic's rewrite was used. unreviewed: no usable verdict.
    // screened: Jev judged it clean and the critic call was skipped (draftScreen.ts).
    critique: "passed" | "corrected" | "unreviewed" | "screened";
    check?: MessageCheck;
}

export function buildProvenance(input: {
    retrievalOn: boolean;
    briefOn: boolean;
    rubricCritic: boolean;
    playbook: number;
    examples: number;
    briefUsed: boolean;
    critique: CopyProvenance["critique"];
}): CopyProvenance {
    return {
        v: 1,
        node: "A",
        prompts: {
            draft: promptRef("email.nodeA"),
            system: promptRef("email.nodeA.system"),
            critique: input.critique === "screened" ? JEV_SCREEN_REF : promptRef(input.rubricCritic ? "email.critique.rubric" : "email.critique"),
        },
        flags: { retrieval: input.retrievalOn, brief: input.briefOn, rubricCritic: input.rubricCritic },
        context: { playbook: input.playbook, examples: input.examples, brief: input.briefUsed },
        critique: input.critique,
    };
}

// The older draft path (email-worker) has no retrieval or brief, and a critic only when LEGACY_CRITIC is
// on, so what it records is the prompt that wrote the email (and the critic, if it ran), to compare
// against the composer in copy:outcomes.
export function legacyProvenance(batch: boolean, review?: { critique: CopyProvenance["critique"]; rubricCritic: boolean }): CopyProvenance {
    return {
        v: 1,
        node: "legacy",
        prompts: {
            draft: promptRef(batch ? "email.legacyBatch" : "email.legacyDraft"),
            system: "none",
            critique: review?.critique === "screened" ? JEV_SCREEN_REF : review ? promptRef(review.rubricCritic ? "email.critique.rubric" : "email.critique") : "none",
        },
        flags: { retrieval: false, brief: false, rubricCritic: review?.rubricCritic ?? false },
        context: { playbook: 0, examples: 0, brief: false },
        critique: review?.critique ?? "unreviewed",
    };
}

// A LinkedIn connection note or follow-up: one prompt, no retrieval or brief, and a critic only when
// LINKEDIN_CRITIC is on.
export function linkedinProvenance(kind: "connect" | "followUp", review?: { critique: CopyProvenance["critique"] }): CopyProvenance {
    return {
        v: 1,
        node: "linkedin",
        prompts: {
            draft: promptRef(kind === "connect" ? "linkedin.connect" : "linkedin.followUp"),
            system: "none",
            critique: review?.critique === "screened" ? JEV_SCREEN_REF : review ? promptRef("linkedin.critique") : "none",
        },
        flags: { retrieval: false, brief: false, rubricCritic: false },
        context: { playbook: 0, examples: 0, brief: false },
        critique: review?.critique ?? "unreviewed",
    };
}

// Reads provenance back from a JSON column or a held approval, ignoring anything that is not ours.
export function readProvenance(value: unknown): CopyProvenance | null {
    if (typeof value !== "object" || value === null) return null;
    const p = value as Partial<CopyProvenance>;
    return p.v === 1 && (p.node === "A" || p.node === "legacy" || p.node === "linkedin") && p.prompts && p.flags && p.context && typeof p.critique === "string" ? (p as CopyProvenance) : null;
}
