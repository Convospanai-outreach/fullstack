import { NextResponse } from "next/server";
import { createLinkedInTask } from "@/lib/linkedinTask";
import { DO_NOT_CONTACT_MESSAGE, isBlockedOnChannel } from "@/lib/leadOptOut";
import { prisma } from "@/lib/db";
import { getCurrentContextFromRequest } from "@/lib/auth";
import type { NextRequest } from "next/server";
import { internalErrorMessage } from "@/lib/internalError";

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
    try {
        const { userId, teamId } = await getCurrentContextFromRequest(req);
        if (!userId || !teamId) {
            return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
        }

        const { id } = await params;
        const body = await req.json();
        const { action, message } = body; // action: "CONNECT", "MESSAGE"

        const lead = await prisma.lead.findUnique({ where: { id, teamId } });
        if (!lead || !lead.linkedIn) {
            return NextResponse.json({ error: "Lead or LinkedIn URL not found" }, { status: 404 });
        }

        if (action !== "CONNECT" && action !== "MESSAGE") {
            return NextResponse.json({ error: "Invalid action" }, { status: 400 });
        }
        if (isBlockedOnChannel(lead.status, "SOCIAL")) {
            return NextResponse.json({ error: DO_NOT_CONTACT_MESSAGE }, { status: 409 });
        }
        await createLinkedInTask({
            teamId, userId, lead, profileUrl: lead.linkedIn, action,
            message: typeof message === "string" ? message : undefined,
        });

        return NextResponse.json({ success: true });
    } catch (error: any) {
        return NextResponse.json({ error: internalErrorMessage(error) }, { status: 500 });
    }
}
