import { NextRequest } from "next/server";
import { getCurrentContext } from "@/lib/auth";
import { APIError, handleAPIError, successResponse } from "@/lib/apiResponse";
import { authorizeRole, TeamRole } from "@/lib/permissions";
import { leadCheckReport } from "@/modules/lead-check/leadCheckReport";

// GET /api/lead-checks?icpId= - what the lead check says and what people decided, for all audiences or one. Read only.
export async function GET(req: NextRequest) {
    try {
        const { teamId, userId } = await getCurrentContext();
        if (!teamId || !userId) {
            throw new APIError("Unauthorized", 401, "UNAUTHORIZED");
        }

        await authorizeRole(userId, teamId, TeamRole.MEMBER);

        const icpId = new URL(req.url).searchParams.get("icpId") || undefined;
        return successResponse(await leadCheckReport(teamId, icpId));
    } catch (error) {
        return handleAPIError(error);
    }
}
