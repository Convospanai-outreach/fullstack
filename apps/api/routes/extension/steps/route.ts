import { NextRequest, NextResponse } from "next/server";
import { validateExtensionAuth } from "../_lib/auth";
import { resolveExtensionTeamScope } from "../_lib/teamScope";
import { listDueLinkedInSteps } from "@/services/extensionLeadCaptureService";
import { inviteSlots, linkedInCounts, recentLinkedInContacts } from "@/services/linkedInQueue";
import { internalErrorMessage } from "@/lib/internalError";

// LinkedIn sequence steps waiting on the person signed in to the extension.
export async function GET(req: NextRequest) {
    try {
        const auth = await validateExtensionAuth(req);
        if (!auth.ok) {
            return NextResponse.json({ success: false, error: auth.error, code: auth.code }, { status: auth.status });
        }
        const teamScope = resolveExtensionTeamScope(auth.teamIds, req.headers.get("x-team-id"));
        if (!teamScope.ok) {
            return NextResponse.json({ success: false, error: teamScope.error, code: teamScope.code }, { status: teamScope.status });
        }
        const [{ cap, left }, counts, recent] = await Promise.all([
            inviteSlots(auth.user.id),
            linkedInCounts(auth.user.id, teamScope.teamId),
            recentLinkedInContacts(auth.user.id, teamScope.teamId),
        ]);
        const due = { inviteSlots: left, heldRunIds: [] as string[], truncated: false };
        const steps = await listDueLinkedInSteps(teamScope.teamId, auth.user.id, due);
        const { heldRunIds, truncated } = due;
        return NextResponse.json({ success: true, steps, recent, queue: { weeklyInviteCap: cap, heldBack: heldRunIds.length, heldRunIds, truncated, ...counts } });
    } catch (error) {
        return NextResponse.json({ success: false, error: internalErrorMessage(error, "Internal error") }, { status: 500 });
    }
}
