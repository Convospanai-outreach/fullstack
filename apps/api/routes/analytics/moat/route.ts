import { NextResponse } from "next/server";
import { getCurrentContext } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { getMoatMetrics } from "@/modules/analytics/moatMetrics";

// Signal metrics for the caller's team. Not there unless the moat_metrics switch is on.
export async function GET(req: Request) {
    const { teamId } = await getCurrentContext();
    if (!teamId) return new NextResponse("Unauthorized", { status: 401 });

    try {
        const flag = await prisma.featureFlag.findUnique({ where: { key: "moat_metrics" }, select: { isEnabled: true } });
        if (!flag?.isEnabled) return new NextResponse("Not Found", { status: 404 });

        const requested = Number(new URL(req.url).searchParams.get("months") ?? 3);
        const months = Number.isFinite(requested) ? Math.min(Math.max(Math.trunc(requested), 1), 12) : 3;
        return NextResponse.json(await getMoatMetrics(teamId, months));
    } catch (error) {
        console.error("[Moat metrics API] Error:", error instanceof Error ? error.message : error);
        return new NextResponse("Internal Server Error", { status: 500 });
    }
}
