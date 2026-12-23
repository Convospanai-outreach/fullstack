import { NextRequest } from "next/server";
import { getCurrentContext } from "@/lib/auth";
import { APIError, handleAPIError, successResponse } from "@/lib/apiResponse";
import { authorizeRole, TeamRole } from "@/lib/permissions";
import { leadCheckGroupLeads, listLimit } from "@/modules/lead-check/leadCheckReport";

// GET /api/lead-checks/leads?icpId=&verdict=&label=&limit= - the undecided leads of one group. Read only.
export async function GET(req: NextRequest) {
    try {
        const { teamId, userId } = await getCurrentContext();
        if (!teamId || !userId) {
            throw new APIError("Unauthorized", 401, "UNAUTHORIZED");
        }

        await authorizeRole(userId, teamId, TeamRole.MEMBER);

        const query = new URL(req.url).searchParams;
        const icpId = query.get("icpId");
        const verdict = query.get("verdict");
        const label = query.get("label");
        if (!icpId || !label || (verdict !== "REVIEW" && verdict !== "REJECT")) {
            throw new APIError("icpId, verdict and label are required", 400, "VALIDATION_ERROR");
        }
        return successResponse(await leadCheckGroupLeads(teamId, { icpId, verdict, label }, listLimit(query.get("limit"))));
    } catch (error) {
        return handleAPIError(error);
    }
}
