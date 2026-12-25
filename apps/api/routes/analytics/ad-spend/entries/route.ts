import { handleAPIError, successResponse } from "@/lib/apiResponse";
import { TeamRole } from "@/lib/permissions";
import { listSpend } from "@/modules/growth/adSpend";
import { spendContext } from "@/modules/growth/adSpendRequest";

// GET /analytics/ad-spend/entries?skip= : every entry the team has, newest first, 50 at a time.
export async function GET(req: Request) {
    try {
        const { teamId } = await spendContext(TeamRole.VIEWER);
        const skip = Number(new URL(req.url).searchParams.get("skip"));
        return successResponse(await listSpend(teamId, Number.isInteger(skip) && skip > 0 ? skip : 0));
    } catch (error) {
        return handleAPIError(error);
    }
}
