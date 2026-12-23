import { NextRequest } from "next/server";
import { z } from "zod";
import { getCurrentContext } from "@/lib/auth";
import { APIError, handleAPIError, successResponse } from "@/lib/apiResponse";
import { authorizeRole, TeamRole } from "@/lib/permissions";
import { parseBody } from "@/lib/validation/parseBody";
import { decideLeads } from "@/modules/lead-check/leadDecisions";

const decideSchema = z.object({
    icpId: z.string().min(1).max(100),
    label: z.string().min(1).max(300),
    verdict: z.enum(["REVIEW", "REJECT"]).optional(),
    decision: z.enum(["PASS", "REJECT"]).nullable(),
    leadIds: z.array(z.string().min(1).max(100)).min(1).max(500).optional(),
});

// POST /api/lead-checks/decide - a person's answer for one group of leads, or for single leads of it. decision null undoes it.
export async function POST(req: NextRequest) {
    try {
        const { teamId, userId } = await getCurrentContext();
        if (!teamId || !userId) {
            throw new APIError("Unauthorized", 401, "UNAUTHORIZED");
        }

        await authorizeRole(userId, teamId, TeamRole.MEMBER);

        const parsed = await parseBody(req, decideSchema);
        if (!parsed.ok) return parsed.response;
        return successResponse(await decideLeads({ teamId, userId, ...parsed.data }));
    } catch (error) {
        return handleAPIError(error);
    }
}
