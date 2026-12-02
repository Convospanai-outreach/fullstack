import { NextRequest, NextResponse } from "next/server";
import { getCurrentContextFromRequest } from "@/lib/auth";
import { buildApprovalContext } from "@/modules/governance/approvalContext";

// The context capsule for an outreach message waiting for approval. Anyone in the team who can see the approvals list
// can read it. Free: no AI or Crystal call is made here.
export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
    const { userId, teamId } = await getCurrentContextFromRequest(req);
    if (!userId || !teamId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

    const context = await buildApprovalContext((await params).id, teamId);
    if (!context) return NextResponse.json({ error: "No context for this approval" }, { status: 404 });
    return NextResponse.json(context);
}
