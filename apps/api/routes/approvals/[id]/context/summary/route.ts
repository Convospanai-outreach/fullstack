import { NextRequest, NextResponse } from "next/server";
import { getCurrentContextFromRequest } from "@/lib/auth";
import { checkTeamPermission, TeamRole } from "@/lib/permissions";
import { summarizeApprovalContext } from "@/modules/governance/approvalContext";

// "Summarise with AI" on an approval's context capsule. Uses team credits, so it needs MEMBER like other
// credit-spending actions. Made once per approval and kept, so pressing again costs nothing.
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
    const { userId, teamId } = await getCurrentContextFromRequest(req);
    if (!userId || !teamId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    if (!(await checkTeamPermission(userId, teamId, TeamRole.MEMBER))) {
        return NextResponse.json({ error: "Insufficient permissions" }, { status: 403 });
    }

    try {
        const summary = await summarizeApprovalContext((await params).id, teamId, userId);
        if (!summary) return NextResponse.json({ error: "No context for this approval" }, { status: 404 });
        return NextResponse.json(summary);
    } catch (error) {
        const message = error instanceof Error ? error.message : "";
        if (message.includes("Insufficient credits")) return NextResponse.json({ error: "Not enough credits for an AI summary." }, { status: 402 });
        console.error("[ApprovalContext] Summary failed:", message);
        return NextResponse.json({ error: "The summary could not be made. Try again shortly." }, { status: 502 });
    }
}
