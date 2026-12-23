import { getCurrentContext } from "@/lib/auth";
import { APIError, handleAPIError, successResponse } from "@/lib/apiResponse";
import { authorizeRole, TeamRole } from "@/lib/permissions";
import { quietLeads } from "@/modules/lead-stage/leadStageRules";

// GET /api/lead-stages/quiet - Hot leads that did nothing for two weeks. Read only.
export async function GET() {
    try {
        const { teamId, userId } = await getCurrentContext();
        if (!teamId || !userId) {
            throw new APIError("Unauthorized", 401, "UNAUTHORIZED");
        }

        await authorizeRole(userId, teamId, TeamRole.MEMBER);

        return successResponse({ leads: await quietLeads(teamId) });
    } catch (error) {
        return handleAPIError(error);
    }
}
