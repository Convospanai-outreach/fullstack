import { getCurrentContext } from "@/lib/auth";
import { APIError, handleAPIError, successResponse } from "@/lib/apiResponse";
import { authorizeRole, TeamRole } from "@/lib/permissions";
import { getChannelReport } from "@/modules/growth/channelReport";
import { parseFunnelRange } from "@/modules/landing-agent/funnelReport";

// GET /analytics/channels?from=&to= : the all-channel report. The range defaults to the last 30 days, 90 at most.
export async function GET(req: Request) {
    try {
        const { userId, teamId } = await getCurrentContext();
        if (!userId || !teamId) throw new APIError("Unauthorized", 401, "UNAUTHORIZED");
        await authorizeRole(userId, teamId, TeamRole.VIEWER);

        const params = new URL(req.url).searchParams;
        const now = new Date();
        const range = parseFunnelRange({ from: params.get("from") ?? undefined, to: params.get("to") ?? undefined }, now);
        if (!range.ok) {
            const message = range.reason === "range_too_long" ? "The report covers at most 90 days" : "Choose a valid date range";
            throw new APIError(message, 400, "VALIDATION_ERROR");
        }

        return successResponse(await getChannelReport(teamId, { from: range.from, to: range.to }, now));
    } catch (error) {
        return handleAPIError(error);
    }
}
