import { NextResponse } from "next/server";
import { getCurrentContext } from "@/lib/auth";
import { callEdgeNode, getTeamEdgeNode } from "@/lib/edgeNode";

// Sends a fixed sample sentence (no lead data) to the team's own node, /v1/score_intent, so an admin can see it answer.
const SAMPLE_TEXT = "They asked for pricing and a demo this week.";

export async function POST() {
    const ctx = await getCurrentContext();
    if (!ctx.teamId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

    const startedAt = Date.now();
    try {
        const node = await getTeamEdgeNode(ctx.teamId);
        if (!node) return NextResponse.json({ success: false, error: "No edge node is connected to this workspace." }, { status: 409 });
        const body = (await callEdgeNode(node, "/v1/score_intent", { body: { text: SAMPLE_TEXT }, timeoutMs: 8000 })) as { score?: unknown };
        if (typeof body.score !== "number") return NextResponse.json({ success: false, error: "Edge node returned no score." }, { status: 502 });
        return NextResponse.json({ success: true, data: { score: body.score, latencyMs: Date.now() - startedAt } });
    } catch (error: any) {
        return NextResponse.json({ success: false, error: error?.message || "Edge node unreachable." }, { status: 502 });
    }
}
