import { isDoNotContactStatus } from "@/lib/leadOptOut";
import { AUTOMATIC_CAUSES, type StageCause } from "../../../../../packages/db/leadStage";

// The points rules, for teams with the switch on (OrganizationPolicy.usesStageRules). Pure: leadEvidence.ts reads the
// records, leadStageSweep.ts and LeadScoringService.ts act on the answer.

export type EarlyStage = "COLD" | "WARM" | "HOT";

export type Evidence = {
    /** The first real click in each email: 10 seconds or more after it was sent. Mail scanners are faster. */
    clicks: { at: Date; secondsAfterSend: number }[];
    /** The lead accepted our LinkedIn invitation. */
    invitationAt: Date | null;
    /** The latest strong buying signal about the lead's company. */
    signalAt: Date | null;
    /** The lead filled in our form or lead ad. */
    form: boolean;
    /** The logged stage changes, oldest first. */
    moves: { from: string; to: string; cause: string }[];
};

export type PointsPart = { name: string; points: number; text: string };

export type StageDecision = {
    points: number;
    parts: PointsPart[];
    /** Where the evidence puts the lead. */
    target: string;
    /** The next move on the way there: up one stage at a time, down at once. Null when it stays. */
    step: { to: EarlyStage; cause: "POINTS" | "FORM"; why: string } | null;
    /** It would cool down, but nobody recorded why it is in this stage, so it stays. */
    unknownOrigin: boolean;
};

const STAGES: readonly EarlyStage[] = ["COLD", "WARM", "HOT"];
export const WARM_POINTS = 30;
export const HOT_POINTS = 60;
const CLICK = 15;
const CLICKS_COUNTED = 2;
const INVITATION = 15;
const SIGNAL = 25;
export const MIN_CLICK_SECONDS = 10;

/** Points halve every 30 days in steps, so two clicks a few days apart are still 30. */
const HALF_LIFE_MS = 30 * 86_400_000;
const worth = (points: number, at: Date, now: Date) => points * 0.5 ** Math.max(0, Math.floor((now.getTime() - at.getTime()) / HALF_LIFE_MS));

/** Points on the 0 to 1 scale of Lead.intentScore, where 0.4 is Warm and 0.7 is Hot. Sequence conditions and reports read that. */
export function intentOf(points: number): number {
    if (points <= WARM_POINTS) return (points / WARM_POINTS) * 0.4;
    if (points <= HOT_POINTS) return 0.4 + ((points - WARM_POINTS) / (HOT_POINTS - WARM_POINTS)) * 0.3;
    return Math.min(1, 0.7 + ((points - HOT_POINTS) / (100 - HOT_POINTS)) * 0.3);
}

export function countPoints(evidence: Evidence, now: Date): { points: number; parts: PointsPart[] } {
    const emails = evidence.clicks.length;
    // The newest ones. Counted before they fade: a limit on the faded sum would keep old clicks at full points.
    const counted = evidence.clicks.map((click) => worth(CLICK, click.at, now)).sort((a, b) => b - a).slice(0, CLICKS_COUNTED);
    const exact = [
        { name: "Email clicks", value: counted.reduce((sum, value) => sum + value, 0), text: `clicked links in ${emails} ${emails === 1 ? "email" : "emails"}` },
        { name: "LinkedIn", value: evidence.invitationAt ? worth(INVITATION, evidence.invitationAt, now) : 0, text: "accepted your invitation" },
        { name: "Company signal", value: evidence.signalAt ? worth(SIGNAL, evidence.signalAt, now) : 0, text: "strong buying signal about the company" },
    ];
    return {
        points: Math.round(exact.reduce((sum, part) => sum + part.value, 0)),
        parts: exact.map(({ name, value, text }) => ({ name, points: Math.round(value), text })).filter((part) => part.points > 0),
    };
}

/**
 * How low the lead may cool: the stage it was in before the last run of automatic moves, so never below what a person,
 * a form or a reply set. Null when the log does not explain the stage the lead is in.
 */
function lowest(moves: Evidence["moves"], stage: string): EarlyStage | null {
    if (moves.at(-1)?.to !== stage) return null;
    let floor = stage;
    for (let i = moves.length - 1; i >= 0 && AUTOMATIC_CAUSES.includes(moves[i]!.cause as StageCause); i--) floor = moves[i]!.from;
    return floor as EarlyStage;
}

export function decideStage(lead: { pipelineState: string; status: string | null }, evidence: Evidence, now: Date): StageDecision {
    const { points, parts } = countPoints(evidence, now);
    const stays = { points, parts, target: lead.pipelineState, step: null, unknownOrigin: false };

    const current = STAGES.indexOf(lead.pipelineState as EarlyStage);
    if (current < 0) return stays;
    const wanted = points >= HOT_POINTS ? 2 : points >= WARM_POINTS || evidence.form ? 1 : 0;

    if (wanted > current) {
        if (isDoNotContactStatus(lead.status)) return stays;
        const step = current === 0 && evidence.form
            ? { to: "WARM" as const, cause: "FORM" as const, why: "filled in your form" }
            : { to: STAGES[current + 1]!, cause: "POINTS" as const, why: `${points} points: ${parts.map((part) => part.text).join(", ")}` };
        return { ...stays, target: STAGES[wanted]!, step };
    }
    if (wanted < current) {
        const floor = lowest(evidence.moves, lead.pipelineState);
        if (!floor) return { ...stays, unknownOrigin: true };
        const to = STAGES[Math.max(wanted, STAGES.indexOf(floor))]!;
        if (to === lead.pipelineState) return stays;
        return { ...stays, target: to, step: { to, cause: "POINTS", why: `${points} points, ${to === "WARM" ? `Hot needs ${HOT_POINTS}` : `Warm needs ${WARM_POINTS}`}` } };
    }
    return stays;
}
