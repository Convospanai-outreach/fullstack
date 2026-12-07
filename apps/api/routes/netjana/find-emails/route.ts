import { NextResponse } from "next/server";
import { getCurrentContext } from "@/lib/auth";
import { authorizeRole, TeamRole } from "@/lib/permissions";
import { APIError, handleAPIError } from "@/lib/apiResponse";
import { netjanaConfigFor } from "@/modules/netjana-data/netjanaData";
import { findMissingEmails } from "@/modules/netjana-data/findEmails";

export async function POST(_req: Request) {
    try {
        const { userId, teamId } = await getCurrentContext();
        if (!userId || !teamId) throw new APIError("Unauthorized", 401, "UNAUTHORIZED");
        await authorizeRole(userId, teamId, TeamRole.MEMBER);
        if (!netjanaConfigFor(teamId)) throw new APIError("NetJana is not connected for this workspace.", 403, "NETJANA_NOT_CONNECTED");
        return NextResponse.json(await findMissingEmails(teamId));
    } catch (error: any) {
        return handleAPIError(error);
    }
}
