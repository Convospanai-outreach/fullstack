import { NextResponse } from "next/server";
import { icpService } from "../../service/icpService";
import { getCurrentContext } from "@/lib/auth";

export async function GET(
    _req: Request,
    { params }: { params: Promise<{ id: string }> }
) {
    try {
        const { id } = await params;
        const { teamId } = await getCurrentContext();
        if (!teamId) {
            return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 });
        }
        const icp = await icpService.getById(teamId, id);
        if (!icp) {
            return NextResponse.json(
                { ok: false, error: "ICP not found" },
                { status: 404 }
            );
        }
        return NextResponse.json({ ok: true, icp });
    } catch (err: any) {
        return NextResponse.json(
            { ok: false, error: err.message },
            { status: 500 }
        );
    }
}
