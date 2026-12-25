import { NextResponse } from "next/server";
import { icpService } from "../service/icpService";
import { getCurrentContextFromRequest } from "@/lib/auth";
import { internalErrorMessage } from "@/lib/internalError";
import { forbiddenUnlessRole, TeamRole } from "@/lib/permissions";

export async function POST(req: Request) {
    try {
        const { userId, teamId } = await getCurrentContextFromRequest(req);
        if (!userId || !teamId) {
            return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 });
        }
        const forbidden = await forbiddenUnlessRole(userId, teamId, TeamRole.MEMBER);
        if (forbidden) return forbidden;
        const body = await req.json();
        const icp = await icpService.create(teamId, body);
        return NextResponse.json({ ok: true, icp });
    } catch (err: any) {
        return NextResponse.json(
            { ok: false, error: internalErrorMessage(err) },
            { status: 500 }
        );
    }
}
