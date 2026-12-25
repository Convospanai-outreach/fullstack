// Who may move a lead to which stage, and the log entry that goes with every move. The API and the web app both use this
// file, so there is one table of rules. The stage says what the lead did: our own emails, calls and notes never move it.

export const STAGE_CHANGED = "STAGE_CHANGED";

export type LeadStage = "COLD" | "WARM" | "HOT" | "COORDINATING" | "MEETING_CONFIRMED" | "COMPLETED" | "CLOSED_WON" | "CLOSED_LOST";

/**
 * POINTS   what the lead did, added up (or the older score), and Jev agreed
 * SIGNAL   a strong buying signal about the company; only for teams that do not use the stage rules yet
 * FORM     filled in our form or lead ad
 * REPLY    wrote a reply that was read as interested, or as a question about the offer
 * BOOKING  booked a meeting
 * CALLER   what a caller did or reported in the call queue
 * PERSON   a team member moved it
 */
export type StageCause = "POINTS" | "SIGNAL" | "FORM" | "REPLY" | "BOOKING" | "CALLER" | "PERSON";

/** Set without a person or a clear act of the lead behind it, so it may also go down again. */
export const AUTOMATIC_CAUSES: readonly StageCause[] = ["POINTS", "SIGNAL"];

const OPEN: readonly LeadStage[] = ["COLD", "WARM", "HOT", "COORDINATING", "MEETING_CONFIRMED", "COMPLETED"];
const EARLY = OPEN.slice(0, 3);
const BEFORE_MEETING = OPEN.slice(0, 4);

const ALLOWED: Record<Exclude<StageCause, "PERSON">, Partial<Record<LeadStage, readonly LeadStage[]>>> = {
    POINTS: { COLD: ["WARM", "HOT"], WARM: ["COLD", "HOT"], HOT: ["COLD", "WARM"] },
    SIGNAL: { HOT: ["COLD", "WARM"] },
    FORM: { WARM: ["COLD"] },
    REPLY: { HOT: ["COLD", "WARM"] },
    BOOKING: { MEETING_CONFIRMED: BEFORE_MEETING },
    CALLER: { COORDINATING: EARLY, MEETING_CONFIRMED: BEFORE_MEETING, CLOSED_LOST: OPEN },
};

export function mayMove(cause: StageCause, from: string, to: string): boolean {
    if (from === to) return false;
    if (cause !== "PERSON") return ALLOWED[cause][to as LeadStage]?.includes(from as LeadStage) ?? false;
    // A person moves an open lead forward, closes it, corrects Lost to Won, and reopens a lost one as Hot. Won is final.
    if (from === "CLOSED_WON") return false;
    if (from === "CLOSED_LOST") return to === "CLOSED_WON" || to === "HOT";
    if (to === "CLOSED_WON" || to === "CLOSED_LOST") return true;
    return OPEN.indexOf(to as LeadStage) > OPEN.indexOf(from as LeadStage);
}

/** Why a deal was lost. Lead.lostReason holds the code; empty, or a code that is not here, reads as "Not given". */
export const LOST_REASONS = [
    { code: "PRICE", label: "Price" },
    { code: "NO_BUDGET", label: "No budget" },
    { code: "BAD_TIMING", label: "Bad timing" },
    { code: "COMPETITOR", label: "Chose a competitor" },
    { code: "HAS_SOLUTION", label: "Already has a solution" },
    { code: "NOT_A_FIT", label: "Not a fit" },
    { code: "NO_RESPONSE", label: "No response" },
    { code: "OTHER", label: "Other" },
] as const;
export type LostReason = (typeof LOST_REASONS)[number]["code"];
export const LOST_REASON_CODES = LOST_REASONS.map(({ code }) => code);
export const LOST_NOTE_MAX = 200;
export const lostReasonLabel = (code: string | null | undefined): string | null => LOST_REASONS.find((reason) => reason.code === code)?.label ?? null;

/** What a person said about a loss. The note goes only with OTHER. */
export type Lost = { reason: LostReason; note?: string | undefined };

/** The columns for a reason. Only OTHER has a note; one saved earlier stays when none is sent. */
export function lostColumns({ reason, note }: Lost): { lostReason: LostReason; lostNote?: string | null } {
    if (reason !== "OTHER") return { lostReason: reason, lostNote: null };
    return { lostReason: reason, ...(note === undefined ? {} : { lostNote: note || null }) };
}

type StageReason = {
    cause: StageCause;
    why: string;
    userId?: string | null | undefined;
    /** Used only by a move to CLOSED_LOST. Without it the loss has no reason. */
    lost?: Lost | undefined;
};

export type StagePatch = {
    pipelineState: string;
    pipelineStateChangedAt: Date;
    hotAt?: Date;
    wonAt?: Date;
    lostAt?: Date | null;
    lostReason?: LostReason | null;
    lostNote?: string | null;
    leadActivities: { create: { channel: string; type: string; title: string; metadata: { from: string; to: string; cause: StageCause; why: string }; createdBy: string | null } };
};

const LABELS: Record<string, string> = {
    COLD: "Cold", WARM: "Warm", HOT: "Hot", COORDINATING: "Meeting Coordination", MEETING_CONFIRMED: "Meeting Confirmed",
    COMPLETED: "Completed", CLOSED_WON: "Won", CLOSED_LOST: "Lost",
};
const label = (stage: string) => LABELS[stage] ?? stage;

/**
 * The columns that move a lead, or null when the rules do not allow the move. The log entry is a nested create, so the
 * stage and its reason are saved together. Write it with lead.update and the stage it was read as in the filter
 * (`where: { id, pipelineState: lead.pipelineState }`), so a move saved in between is not overwritten.
 */
export function stagePatch(
    lead: { pipelineState?: string | null; hotAt?: Date | null },
    to: string,
    by: StageReason,
    now = new Date(),
): StagePatch | null {
    const from = lead.pipelineState || "COLD";
    const noReason = { lostReason: null, lostNote: null };
    if (!mayMove(by.cause, from, to)) return null;
    return {
        pipelineState: to,
        pipelineStateChangedAt: now,
        ...(to === "HOT" && !lead.hotAt ? { hotAt: now } : {}),
        // An older loss can be in the status only, so a win always clears the reason.
        ...(to === "CLOSED_WON" ? { wonAt: now, ...noReason } : {}),
        ...(to === "CLOSED_LOST" ? { lostAt: now, ...noReason, ...(by.lost ? lostColumns(by.lost) : {}) }
            : from === "CLOSED_LOST" ? { lostAt: null, ...noReason } : {}),
        leadActivities: logEntry(from, to, `${label(from)} to ${label(to)}: ${by.why}`, by),
    };
}

function logEntry(from: string, to: string, title: string, by: StageReason) {
    return {
        create: { channel: "STAGE", type: STAGE_CHANGED, title, metadata: { from, to, cause: by.cause, why: by.why }, createdBy: by.userId ?? null },
    };
}

/** For a lead that is already where this act would put it: logs the act, so the stage no longer counts as set by points. */
export function stageKept(stage: string, by: StageReason): Pick<StagePatch, "leadActivities"> {
    return { leadActivities: logEntry(stage, stage, `Stays ${label(stage)}: ${by.why}`, by) };
}
