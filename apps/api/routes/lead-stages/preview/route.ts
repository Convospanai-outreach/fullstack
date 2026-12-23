import { getCurrentContext } from "@/lib/auth";
import { APIError, handleAPIError, successResponse } from "@/lib/apiResponse";
import { authorizeRole, TeamRole } from "@/lib/permissions";
import { previewStageRules } from "@/modules/lead-stage/leadStageRules";

// GET /api/lead-stages/preview - which leads the stage rules would move now, and why. Read only.
export async function GET() {
    try {
        const { teamId, userId } = await getCurrentContext();
        if (!teamId || !userId) {
            throw new APIError("Unauthorized", 401, "UNAUTHORIZED");
        }

        await authorizeRole(userId, teamId, TeamRole.MEMBER);

        return successResponse(await previewStageRules(teamId));
    } catch (error) {
        return handleAPIError(error);
    }
}
