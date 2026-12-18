import { NextResponse } from "next/server";
import { icpService } from "../../service/icpService";
import { getCurrentContextFromRequest } from "@/lib/auth";
import { internalErrorMessage } from "@/lib/internalError";

export async function DELETE(
    req: Request,
    { params }: { params: Promise<{ id: string }> }
) {
    try {
        const { id } = await params;
        const { teamId } = await getCurrentContextFromRequest(req);
        if (!teamId) {
            return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 });
        }
        const deleted = await icpService.delete(teamId, id);
        if (!deleted) {
            return NextResponse.json({ ok: false, error: "ICP not found" }, { status: 404 });
        }
        return NextResponse.json({ ok: true });
    } catch (err: any) {
        return NextResponse.json(
            { ok: false, error: internalErrorMessage(err) },
            { status: 500 }
        );
    }
}
