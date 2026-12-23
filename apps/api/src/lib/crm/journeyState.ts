// What recording activity on a channel does to a lead's status and stage. Shared by the web journey
// route and the LinkedIn events logged from the extension.
import { isOptedOutStatus } from "@/lib/leadOptOut";

const CLOSED_LEAD_STATUSES = new Set(["WON", "LOST", "CONVERTED", "CLOSED_WON", "CLOSED_LOST"]);
const CLOSED_PIPELINE_STATES = new Set(["CLOSED_WON", "CLOSED_LOST"]);

// The stage records buyer interest, so what we did (a call, a message, a reminder) and a reply nobody has judged
// change only the status. Here only closing the lead with an outcome changes the stage.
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
    // COMPLETED means the meeting was held: only closing the deal with an outcome changes the lead after that.
    if (currentPipeline === "COMPLETED" && !(input.status === "CLOSED" && input.outcome)) {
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
        return { status: "FOLLOW_UP_NEEDED", pipelineState: currentPipeline };
    }
    if (input.status === "REPLIED") {
        return { status: "REPLIED", pipelineState: currentPipeline };
    }
    if (contactedChannels.length >= 2) {
        return { status: "MULTI_CHANNEL_CONTACTED", pipelineState: currentPipeline };
    }
    if (touchedChannels.length >= 2) {
        return { status: "MULTI_CHANNEL_ENGAGED", pipelineState: currentPipeline };
    }
    if (input.status === "CONTACTED") {
        return { status: "CONTACTED", pipelineState: currentPipeline };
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
