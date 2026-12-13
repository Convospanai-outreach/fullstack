import { NextRequest, NextResponse } from "next/server";
import { validateExtensionAuth } from "../_lib/auth";
import { MAX_WEEKLY_INVITE_CAP, setWeeklyInviteCap } from "@/services/linkedInQueue";
import { internalErrorMessage } from "@/lib/internalError";

// The weekly invitation cap of the person signed in to the extension. It is theirs, not the team's.
export async function POST(req: NextRequest) {
    try {
        const auth = await validateExtensionAuth(req);
        if (!auth.ok) {
            return NextResponse.json({ success: false, error: auth.error, code: auth.code }, { status: auth.status });
        }
        const body = await req.json().catch(() => null);
        const cap = Number(body?.weeklyInviteCap);
        if (!Number.isInteger(cap) || cap < 1 || cap > MAX_WEEKLY_INVITE_CAP) {
            return NextResponse.json({ success: false, error: `Enter a number from 1 to ${MAX_WEEKLY_INVITE_CAP}.` }, { status: 400 });
        }
        await setWeeklyInviteCap(auth.user.id, cap);
        return NextResponse.json({ success: true, weeklyInviteCap: cap });
    } catch (error) {
        return NextResponse.json({ success: false, error: internalErrorMessage(error, "Internal error") }, { status: 500 });
    }
}
