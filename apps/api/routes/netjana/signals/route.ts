import { NextResponse } from "next/server";
import { getCurrentContext } from "@/lib/auth";
import { authorizeRole, TeamRole } from "@/lib/permissions";
import { APIError, handleAPIError } from "@/lib/apiResponse";
import { refreshWebsiteSignals } from "@/modules/netjana-data/netjanaData";

// Reads what NetJana knows about the companies' websites onto a campaign's leads (or the given
// leads) and re-scores their ICP fit. Nothing is sent to the leads.
export async function POST(req: Request) {
    try {
        const { userId, teamId } = await getCurrentContext();
        if (!userId || !teamId) throw new APIError("Unauthorized", 401, "UNAUTHORIZED");
        await authorizeRole(userId, teamId, TeamRole.MEMBER);
        const body = await req.json().catch(() => ({}));
        const campaignId = typeof body?.campaignId === "string" && body.campaignId ? body.campaignId : undefined;
        const leadIds = Array.isArray(body?.leadIds) ? body.leadIds.filter((id: unknown): id is string => typeof id === "string").slice(0, 500) : undefined;
        if (!campaignId && !leadIds?.length) throw new APIError("Pick a campaign or some leads.", 400, "VALIDATION_ERROR");
        return NextResponse.json(await refreshWebsiteSignals(teamId, { campaignId, leadIds }));
    } catch (error: any) {
        return handleAPIError(error);
    }
}
