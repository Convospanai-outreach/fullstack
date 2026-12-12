import { NextRequest, NextResponse } from "next/server";
import { getCurrentContextFromRequest } from "@/lib/auth";
import { getWeeklyInviteCap, linkedInCounts } from "@/services/linkedInQueue";
import { internalErrorMessage } from "@/lib/internalError";

// The signed-in person's LinkedIn counts and weekly cap, for the web LinkedIn page.
export async function GET(req: NextRequest) {
    try {
        const { userId, teamId } = await getCurrentContextFromRequest(req);
        if (!userId || !teamId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
        const [counts, weeklyInviteCap] = await Promise.all([linkedInCounts(userId, teamId), getWeeklyInviteCap(userId)]);
        return NextResponse.json({ ...counts, weeklyInviteCap });
    } catch (error) {
        return NextResponse.json({ error: internalErrorMessage(error, "Internal error") }, { status: 500 });
    }
}
