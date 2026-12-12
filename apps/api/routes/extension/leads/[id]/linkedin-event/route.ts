import { NextRequest, NextResponse } from "next/server";
import { validateExtensionAuth } from "../../../_lib/auth";
import { resolveExtensionTeamScope } from "../../../_lib/teamScope";
import { checkTeamPermission, TeamRole } from "@/lib/permissions";
import { recordLinkedInEvent } from "@/services/extensionLeadCaptureService";
import { internalErrorMessage } from "@/lib/internalError";

const EVENTS = ["accepted", "replied", "stop"] as const;

// The person logs what happened on LinkedIn: invitation accepted, reply, or "do not contact me".
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
    try {
        const auth = await validateExtensionAuth(req);
        if (!auth.ok) {
            return NextResponse.json({ success: false, error: auth.error, code: auth.code }, { status: auth.status });
        }
        const teamScope = resolveExtensionTeamScope(auth.teamIds, req.headers.get("x-team-id"));
        if (!teamScope.ok) {
            return NextResponse.json({ success: false, error: teamScope.error, code: teamScope.code }, { status: teamScope.status });
        }
        if (!await checkTeamPermission(auth.user.id, teamScope.teamId, TeamRole.MEMBER)) {
            return NextResponse.json({ success: false, error: "Viewers can't change a lead.", code: "INSUFFICIENT_ROLE" }, { status: 403 });
        }
        const body = await req.json().catch(() => null);
        const event = EVENTS.find((name) => name === body?.event);
        if (!event) return NextResponse.json({ success: false, error: "Unknown event" }, { status: 400 });

        const { id } = await params;
        return NextResponse.json(await recordLinkedInEvent({ teamId: teamScope.teamId, userId: auth.user.id, leadId: id, event }));
    } catch (error) {
        if (error instanceof Error && error.message === "Lead not found") {
            return NextResponse.json({ success: false, error: error.message }, { status: 404 });
        }
        return NextResponse.json({ success: false, error: internalErrorMessage(error, "Internal error") }, { status: 500 });
    }
}
