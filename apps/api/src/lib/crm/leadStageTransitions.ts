// Mirrors apps/web/src/lib/crm/leadStageTransitions.ts. apps/api and apps/web
// are separate deployables (Fastify vs Next.js) with no shared package for
// this logic, so this is a deliberate, exact-copy duplication rather than a
// cross-app import - keep the two files in sync if the state machine changes.

import { mayMove, stageKept, stagePatch, type StageCause } from "../../../../../packages/db/leadStage";

type PrismaLike = {
    lead: {
        findFirst: (args: any) => Promise<any>;
        update: (args: any) => Promise<any>;
    };
};

export const PIPELINE_STAGES = [
    "COLD",
    "WARM",
    "HOT",
    "COORDINATING",
    "MEETING_CONFIRMED",
    "COMPLETED",
    "CLOSED_WON",
    "CLOSED_LOST"
] as const;

export const PIPELINE_LABELS: Record<string, string> = {
    COLD: "New Leads",
    WARM: "Showing interest",
    HOT: "High Intent",
    COORDINATING: "Meeting Coordination",
    MEETING_CONFIRMED: "Meeting Confirmed",
    COMPLETED: "Completed",
    CLOSED_WON: "Won",
    CLOSED_LOST: "Lost"
};

export const LEAD_STATUS_PRIORITY: Record<string, number> = {
    NEW: 0,
    CONTACTED: 1,
    ENGAGED: 2,
    REPLIED: 3,
    QUALIFIED: 4,
    MEETING_SCHEDULED: 5,
    PROPOSAL_SENT: 6,
    WON: 7,
    LOST: 7
};

type LeadState = {
    id: string;
    status?: string | null;
    pipelineState?: string | null;
    teamId?: string | null;
};

type AdvanceParams = {
    leadId: string;
    teamId?: string | null;
    campaignId?: string | null;
    emailId?: string | null;
    /** The team member who did this, for the log. */
    userId?: string | null | undefined;
};

type TransitionResult = {
    leadStageChanged: boolean;
    leadStatus: string;
    pipelineState: string;
    lead: any;
};

type TransitionPatch = {
    status?: string;
    pipelineState?: string;
    hotAt?: Date;
    wonAt?: Date;
    lostAt?: Date;
};

const CLOSED_STATUSES = new Set(["WON", "LOST"]);
const ADVANCED_EMAIL_STATUSES = new Set(["REPLIED", "QUALIFIED", "MEETING_SCHEDULED", "PROPOSAL_SENT", "WON", "LOST"]);
// Compared upper-cased. Automatic transitions never replace these.
const DO_NOT_CONTACT_STATUSES = new Set(["DNC", "DO_NOT_CONTACT", "OPT_OUT", "UNSUBSCRIBED", "BOUNCED", "STOPPED"]);

function priority(map: Record<string, number>, value?: string | null) {
    return map[value || ""] ?? 0;
}

function forwardStatus(current: string, next?: string) {
    if (!next || DO_NOT_CONTACT_STATUSES.has(current.toUpperCase())) return current;
    return priority(LEAD_STATUS_PRIORITY, next) >= priority(LEAD_STATUS_PRIORITY, current) ? next : current;
}

// The pipeline stage (COLD / WARM / HOT ...) records buyer intent, so it does not move on our own actions or on
// weak signals. What each action does:
//   EMAIL_SENT, EMAIL_CLICKED, REPLY_RECEIVED  update the status only (CONTACTED / ENGAGED / REPLIED).
//   EMAIL_OPENED                               changes nothing: opens are inflated by mail-client prefetching.
//   INTERESTED_REPLY                           moves a COLD or WARM lead to HOT. Only called once a reply has been
//                                              judged interested (see replyPromotion in apps/api).
// Engagement alone (clicks, opens) never moves the stage here; the engagement judge in apps/api decides that.
export function calculateLeadTransition(lead: LeadState, action: "EMAIL_SENT" | "EMAIL_OPENED" | "EMAIL_CLICKED" | "REPLY_RECEIVED" | "INTERESTED_REPLY" | "MEETING_SCHEDULED" | "WON" | "LOST", now = new Date()): TransitionPatch {
    const status = lead.status || "NEW";
    const pipelineState = lead.pipelineState || "COLD";

    if (action === "WON") return { status: "WON", pipelineState: "CLOSED_WON", wonAt: now };
    if (action === "LOST") {
        // A won deal stays won: a customer who later writes "not interested" did not undo it.
        if (status === "WON" || pipelineState === "CLOSED_WON") return { status, pipelineState };
        return { status: "LOST", pipelineState: "CLOSED_LOST", lostAt: now };
    }

    if (action === "EMAIL_SENT") {
        if (!["COLD", "WARM"].includes(pipelineState)) {
            return { status, pipelineState };
        }

        return {
            status: ADVANCED_EMAIL_STATUSES.has(status) ? status : forwardStatus(status, "CONTACTED"),
            pipelineState
        };
    }

    if (action === "EMAIL_OPENED") {
        return { status, pipelineState };
    }

    if (action === "EMAIL_CLICKED") {
        return {
            status: ["NEW", "CONTACTED", "ENGAGED"].includes(status) ? forwardStatus(status, "ENGAGED") : status,
            pipelineState
        };
    }

    if (action === "REPLY_RECEIVED") {
        return {
            status: CLOSED_STATUSES.has(status) ? status : forwardStatus(status, "REPLIED"),
            pipelineState
        };
    }

    if (action === "INTERESTED_REPLY") {
        const becomesHot = mayMove("REPLY", pipelineState, "HOT");
        return {
            status: CLOSED_STATUSES.has(status) ? status : forwardStatus(status, "REPLIED"),
            pipelineState: becomesHot ? "HOT" : pipelineState,
            ...(becomesHot ? { hotAt: now } : {})
        };
    }

    if (action === "MEETING_SCHEDULED") {
        return {
            status: CLOSED_STATUSES.has(status) ? status : forwardStatus(status, "MEETING_SCHEDULED"),
            pipelineState: mayMove("BOOKING", pipelineState, "MEETING_CONFIRMED") ? "MEETING_CONFIRMED" : pipelineState
        };
    }

    return { status, pipelineState };
}

// Who moves the stage on each action, and the reason people read in the timeline. The other actions never move it.
const STAGE_REASONS: Partial<Record<Parameters<typeof calculateLeadTransition>[1], { cause: StageCause; why: string }>> = {
    INTERESTED_REPLY: { cause: "REPLY", why: "replied with interest" },
    MEETING_SCHEDULED: { cause: "BOOKING", why: "booked a meeting" },
    WON: { cause: "PERSON", why: "marked as won" },
    LOST: { cause: "PERSON", why: "marked as not interested" },
};

async function advanceLead(prisma: PrismaLike, params: AdvanceParams, action: Parameters<typeof calculateLeadTransition>[1], retries = 2): Promise<TransitionResult> {
    const lead = await prisma.lead.findFirst({
        where: {
            id: params.leadId,
            ...(params.teamId ? { teamId: params.teamId } : {})
        }
    });

    if (!lead) {
        return { leadStageChanged: false, leadStatus: "", pipelineState: "", lead: null };
    }

    const now = new Date();
    const next = calculateLeadTransition(lead, action, now);
    const statusChanged = next.status !== (lead.status || "NEW");
    const reason = STAGE_REASONS[action];
    const move = reason && next.pipelineState ? stagePatch(lead, next.pipelineState, { ...reason, userId: params.userId }, now) : null;
    const data: any = {};

    if (statusChanged) data.status = next.status;
    if (next.wonAt) data.wonAt = next.wonAt;
    if (next.lostAt) data.lostAt = next.lostAt;
    // A lead that points made Hot could cool down again. After an interested reply it may not, so the reply is logged too.
    const kept = action === "INTERESTED_REPLY" && lead.pipelineState === "HOT" && reason ? stageKept("HOT", reason) : null;
    Object.assign(data, move ?? kept);

    let updated = lead;
    if (Object.keys(data).length) {
        try {
            // Status and stage are only written over the value they were read as, so an opt-out or a move saved in between is kept.
            updated = await prisma.lead.update({
                where: { id: lead.id, ...(data.status ? { status: lead.status } : {}), ...(move || kept ? { pipelineState: lead.pipelineState } : {}) },
                data
            });
        } catch (error: any) {
            if (error?.code !== "P2025" || retries <= 0) throw error;
            return advanceLead(prisma, params, action, retries - 1);
        }
    }

    return {
        leadStageChanged: statusChanged || !!move,
        leadStatus: updated.status,
        pipelineState: updated.pipelineState,
        lead: updated
    };
}

export function advanceLeadAfterEmailSent(prisma: PrismaLike, params: AdvanceParams) {
    return advanceLead(prisma, params, "EMAIL_SENT");
}

export function advanceLeadAfterEmailOpened(prisma: PrismaLike, params: AdvanceParams) {
    return advanceLead(prisma, params, "EMAIL_OPENED");
}

export function advanceLeadAfterEmailClicked(prisma: PrismaLike, params: AdvanceParams) {
    return advanceLead(prisma, params, "EMAIL_CLICKED");
}

export function advanceLeadAfterReply(prisma: PrismaLike, params: AdvanceParams) {
    return advanceLead(prisma, params, "REPLY_RECEIVED");
}

export function advanceLeadAfterInterestedReply(prisma: PrismaLike, params: AdvanceParams) {
    return advanceLead(prisma, params, "INTERESTED_REPLY");
}

export function advanceLeadAfterMeetingScheduled(prisma: PrismaLike, params: AdvanceParams) {
    return advanceLead(prisma, params, "MEETING_SCHEDULED");
}

export function advanceLeadToWon(prisma: PrismaLike, params: AdvanceParams) {
    return advanceLead(prisma, params, "WON");
}

export function advanceLeadToLost(prisma: PrismaLike, params: AdvanceParams) {
    return advanceLead(prisma, params, "LOST");
}
