import { NextRequest, NextResponse } from "next/server";
import { validateExtensionAuth } from "../../../_lib/auth";
import { resolveExtensionTeamScope } from "../../../_lib/teamScope";
import { checkTeamPermission, TeamRole } from "@/lib/permissions";
import { writeLinkedInStepDraft } from "@/services/extensionLeadCaptureService";

const isInsufficientCredits = (e: unknown) => /insufficient credits/i.test(String((e as Error)?.message || ""));

// Writes a fresh draft for a LinkedIn step in the extension's list (OPEN-368). Nothing is saved or
// sent: the person reviews the text and sends it on LinkedIn themselves. Billed to the team, so it
// needs the same team role as marking the step done (MEMBER).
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
            return NextResponse.json({ success: false, error: "Viewers can't write drafts.", code: "INSUFFICIENT_ROLE" }, { status: 403 });
        }

        const { id } = await params;
        const result = await writeLinkedInStepDraft({ teamId: teamScope.teamId, userId: auth.user.id, runId: id });
        return NextResponse.json(result);
    } catch (error) {
        if (isInsufficientCredits(error)) {
            return NextResponse.json({ success: false, error: "Your workspace is out of AI credits.", code: "INSUFFICIENT_CREDITS" }, { status: 402 });
        }
        const message = error instanceof Error ? error.message : "Internal error";
        if (message === "Step not found" || message === "Lead not found") return NextResponse.json({ success: false, error: message }, { status: 404 });
        if (message === "This step has no message to write") return NextResponse.json({ success: false, error: message }, { status: 422 });
        return NextResponse.json({ success: false, error: "Couldn't write a draft right now. Try again." }, { status: 500 });
    }
}
