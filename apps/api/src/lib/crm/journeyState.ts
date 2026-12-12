// What recording activity on a channel does to a lead's status and stage. Shared by the web journey
// route and the LinkedIn events logged from the extension.
import { isOptedOutStatus } from "@/lib/leadOptOut";

const CLOSED_LEAD_STATUSES = new Set(["WON", "LOST", "CONVERTED"]);
const CLOSED_PIPELINE_STATES = new Set(["CLOSED_WON", "CLOSED_LOST", "COMPLETED"]);
const PIPELINE_RANK: Record<string, number> = {
    COLD: 0,
    WARM: 1,
    HOT: 2,
    COORDINATING: 3,
    MEETING_CONFIRMED: 4,
    COMPLETED: 5,
    CLOSED_WON: 6,
    CLOSED_LOST: 6,
};

function forwardPipeline(current: string | null | undefined, next: string) {
    const currentState = current || "COLD";
    if (CLOSED_PIPELINE_STATES.has(currentState)) return currentState;
    return (PIPELINE_RANK[next] ?? 0) > (PIPELINE_RANK[currentState] ?? 0) ? next : currentState;
}

export function resolveOverallState(input: {
    currentStatus?: string | null;
    currentPipeline?: string | null;
    channel: string;
    status: string;
    outcome?: string;
    channelStatuses: Array<{ channel: string; status: string }>;
}) {
    const currentStatus = input.currentStatus || "NEW";
    const currentPipeline = input.currentPipeline || "COLD";
    if (CLOSED_LEAD_STATUSES.has(currentStatus) || CLOSED_PIPELINE_STATES.has(currentPipeline)) {
        return { status: currentStatus, pipelineState: currentPipeline };
    }

    if (input.status === "CLOSED") {
        if (input.outcome === "WON") return { status: "WON", pipelineState: "CLOSED_WON" };
        if (input.outcome === "LOST" || input.outcome === "NOT_RELEVANT") return { status: "LOST", pipelineState: "CLOSED_LOST" };
        return { status: currentStatus, pipelineState: currentPipeline };
    }

    const merged = new Map(input.channelStatuses.map((item) => [item.channel, item.status]));
    merged.set(input.channel, input.status);
    const touchedChannels = [...merged.values()].filter((status) => status !== "NOT_STARTED");
    const contactedChannels = [...merged.values()].filter((status) => ["CONTACTED", "REPLIED", "FOLLOW_UP", "CLOSED"].includes(status));

    if (input.status === "FOLLOW_UP") {
        return { status: "FOLLOW_UP_NEEDED", pipelineState: forwardPipeline(currentPipeline, "WARM") };
    }
    if (input.status === "REPLIED") {
        return { status: "REPLIED", pipelineState: forwardPipeline(currentPipeline, "HOT") };
    }
    if (contactedChannels.length >= 2) {
        return { status: "MULTI_CHANNEL_CONTACTED", pipelineState: forwardPipeline(currentPipeline, "WARM") };
    }
    if (touchedChannels.length >= 2) {
        return { status: "MULTI_CHANNEL_ENGAGED", pipelineState: forwardPipeline(currentPipeline, "WARM") };
    }
    if (input.status === "CONTACTED") {
        return { status: "CONTACTED", pipelineState: forwardPipeline(currentPipeline, input.channel === "CALL" ? "COORDINATING" : "WARM") };
    }
    if (input.status === "CAPTURED" && input.channel === "LINKEDIN") {
        return { status: "LINKEDIN_CAPTURED", pipelineState: currentPipeline };
    }

    return { status: currentStatus, pipelineState: currentPipeline };
}

// The columns to change on the lead. Recording activity never replaces a do-not-contact status.
export function journeyLeadPatch(
    lead: { status?: string | null; pipelineState?: string | null; hotAt?: Date | null; wonAt?: Date | null; lostAt?: Date | null },
    next: { status: string; pipelineState: string },
    now: Date,
) {
    const patch: Record<string, any> = {};
    if (next.status !== (lead.status || "NEW") && !isOptedOutStatus(lead.status)) patch.status = next.status;
    if (next.pipelineState !== (lead.pipelineState || "COLD")) {
        patch.pipelineState = next.pipelineState;
        patch.pipelineStateChangedAt = now;
    }
    if (next.pipelineState === "HOT" && !lead.hotAt) patch.hotAt = now;
    if (next.pipelineState === "CLOSED_WON" && !lead.wonAt) patch.wonAt = now;
    if (next.pipelineState === "CLOSED_LOST" && !lead.lostAt) patch.lostAt = now;
    return patch;
}
