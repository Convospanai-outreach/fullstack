import { NextResponse } from "next/server";
import { icpService } from "../../service/icpService";
import { getCurrentContextFromRequest } from "@/lib/auth";
import { internalErrorMessage } from "@/lib/internalError";
import { forbiddenUnlessRole, TeamRole } from "@/lib/permissions";

export async function PUT(
    req: Request,
    { params }: { params: Promise<{ id: string }> }
) {
    try {
        const { id } = await params;
        const { userId, teamId } = await getCurrentContextFromRequest(req);
        if (!userId || !teamId) {
            return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 });
        }
        const forbidden = await forbiddenUnlessRole(userId, teamId, TeamRole.MEMBER);
        if (forbidden) return forbidden;
        const body = await req.json();
        const icp = await icpService.update(teamId, id, body);
        if (!icp) {
            return NextResponse.json({ ok: false, error: "ICP not found" }, { status: 404 });
        }
        return NextResponse.json({ ok: true, icp });
    } catch (err: any) {
        return NextResponse.json(
            { ok: false, error: internalErrorMessage(err) },
            { status: 500 }
        );
    }
}
