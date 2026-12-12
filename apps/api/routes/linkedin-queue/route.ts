import { NextRequest, NextResponse } from "next/server";
import { getCurrentContextFromRequest } from "@/lib/auth";
import { getWeeklyInviteCap, linkedInCounts } from "@/services/linkedInQueue";
import { internalErrorMessage } from "@/lib/internalError";
import { APIError } from "@/lib/apiResponse";

// The signed-in person's LinkedIn counts and weekly cap, for the web LinkedIn page.
export async function GET(req: NextRequest) {
    try {
        const { userId, teamId } = await getCurrentContextFromRequest(req);
        if (!userId || !teamId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
        const [counts, weeklyInviteCap] = await Promise.all([linkedInCounts(userId, teamId), getWeeklyInviteCap(userId)]);
        return NextResponse.json({ ...counts, weeklyInviteCap });
    } catch (error) {
        // Such as "choose a workspace" (409): the caller can act on it.
        if (error instanceof APIError && error.statusCode < 500) {
            return NextResponse.json({ error: error.message, code: error.code }, { status: error.statusCode });
        }
        return NextResponse.json({ error: internalErrorMessage(error, "Internal error") }, { status: 500 });
    }
}
