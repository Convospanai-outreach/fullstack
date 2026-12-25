import { NextResponse } from "next/server";
import { getCurrentContext } from "@/lib/auth";
import { APIError, handleAPIError, successResponse } from "@/lib/apiResponse";
import { prisma } from "@/lib/db";
import { authorizeRole, TeamRole } from "@/lib/permissions";
import { getGrowthPulse } from "@/modules/growth/growthPulse";
import { parseWeek } from "@/modules/growth/period";

// GET /analytics/pulse?week=YYYY-MM-DD : the Growth Pulse of the week that date falls in, the last full week when no
// date is given. Not there unless the growth_pulse switch is on.
export async function GET(req: Request) {
    try {
        const { userId, teamId } = await getCurrentContext();
        if (!userId || !teamId) throw new APIError("Unauthorized", 401, "UNAUTHORIZED");
        const flag = await prisma.featureFlag.findUnique({ where: { key: "growth_pulse" }, select: { isEnabled: true } });
        if (!flag?.isEnabled) return new NextResponse("Not Found", { status: 404 });
        await authorizeRole(userId, teamId, TeamRole.VIEWER);

        const now = new Date();
        const period = parseWeek(new URL(req.url).searchParams.get("week"), now);
        if (!period) throw new APIError("Choose a real date, today or earlier, written like 2026-12-14", 400, "VALIDATION_ERROR");
        return successResponse(await getGrowthPulse(teamId, period, now));
    } catch (error) {
        return handleAPIError(error);
    }
}
