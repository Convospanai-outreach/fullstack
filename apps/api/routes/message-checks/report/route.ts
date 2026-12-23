import { getCurrentContext } from "@/lib/auth";
import { APIError, handleAPIError, successResponse } from "@/lib/apiResponse";
import { authorizeRole, TeamRole } from "@/lib/permissions";
import { messageCheckReport } from "@/modules/email-campaigner/service/messageCheckReport";

// GET /api/message-checks/report - what the check said about the AI messages of the last 30 days. Read only.
export async function GET() {
    try {
        const { teamId, userId } = await getCurrentContext();
        if (!teamId || !userId) {
            throw new APIError("Unauthorized", 401, "UNAUTHORIZED");
        }

        await authorizeRole(userId, teamId, TeamRole.MEMBER);

        return successResponse(await messageCheckReport(teamId));
    } catch (error) {
        return handleAPIError(error);
    }
}
