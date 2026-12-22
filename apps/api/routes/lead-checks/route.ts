import { NextRequest } from "next/server";
import { getCurrentContext } from "@/lib/auth";
import { APIError, handleAPIError, successResponse } from "@/lib/apiResponse";
import { authorizeRole, TeamRole } from "@/lib/permissions";
import { leadCheckReport, listLimit } from "@/modules/lead-check/leadCheckReport";

// GET /api/lead-checks?icpId=&limit= - what the lead check says and what people decided, for all audiences or one. Read only.
export async function GET(req: NextRequest) {
    try {
        const { teamId, userId } = await getCurrentContext();
        if (!teamId || !userId) {
            throw new APIError("Unauthorized", 401, "UNAUTHORIZED");
        }

        await authorizeRole(userId, teamId, TeamRole.MEMBER);

        const query = new URL(req.url).searchParams;
        return successResponse(await leadCheckReport(teamId, query.get("icpId") || undefined, listLimit(query.get("limit"))));
    } catch (error) {
        return handleAPIError(error);
    }
}
