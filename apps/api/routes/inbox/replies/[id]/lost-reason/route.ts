import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getCurrentContextFromRequest } from "@/lib/auth";
import { handleAPIError } from "@/lib/apiResponse";
import { parseBody } from "@/lib/validation/parseBody";
import { LOST_NOTE_MAX, LOST_REASON_CODES } from "../../../../../../../packages/db/leadStage";

const LostReasonSchema = z.object({
    reason: z.enum(LOST_REASON_CODES),
    note: z.string().trim().max(LOST_NOTE_MAX).optional(), // saved only with OTHER
});

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
    try {
        const { userId, teamId } = await getCurrentContextFromRequest(req);
        if (!userId || !teamId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

        const parsed = await parseBody(req, LostReasonSchema);
        if (!parsed.ok) return parsed.response;

        const { id } = await params;
        const { saveReplyLostReason } = await import("@/modules/inbox/actionInboxService");
        return NextResponse.json(await saveReplyLostReason(teamId, id, parsed.data));
    } catch (error) {
        return handleAPIError(error);
    }
}
