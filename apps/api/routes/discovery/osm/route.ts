import { NextResponse } from "next/server";
import { getCurrentContext } from "@/lib/auth";
import { authorizeRole, TeamRole } from "@/lib/permissions";
import { APIError, handleAPIError } from "@/lib/apiResponse";
import { osmDiscoveryLimiter } from "@/lib/rate-limit";
import { CITIES } from "@/modules/discovery/osm/cities";
import { SUPPORTED_TERMS } from "@/modules/discovery/osm/tagMap";
import { OSM_ATTRIBUTION } from "@/modules/discovery/osm/osmDiscovery";
import {
    importOsmLeads, isOsmDiscoveryEnabled, remainingToday,
    OSM_DAILY_LEAD_CAP, OSM_DEFAULT_RADIUS_KM, OSM_MAX_RADIUS_KM,
} from "@/modules/discovery/osm/osmLeadImport";

// What the Discover page needs: whether it's on, the choices, and today's remaining allowance.
export async function GET(_req: Request) {
    try {
        const { userId, teamId } = await getCurrentContext();
        if (!userId || !teamId) throw new APIError("Unauthorized", 401, "UNAUTHORIZED");
        if (!(await isOsmDiscoveryEnabled())) return NextResponse.json({ enabled: false });
        return NextResponse.json({
            enabled: true,
            cities: CITIES.map(c => c.name),
            terms: Object.keys(SUPPORTED_TERMS),
            radiusKm: { default: OSM_DEFAULT_RADIUS_KM, max: OSM_MAX_RADIUS_KM },
            dailyCap: OSM_DAILY_LEAD_CAP,
            remainingToday: await remainingToday(teamId),
            attribution: OSM_ATTRIBUTION,
        });
    } catch (error: any) {
        return handleAPIError(error);
    }
}

// Search OpenStreetMap and add the businesses found as leads (no campaign, nothing sent).
export async function POST(req: Request) {
    try {
        const { userId, teamId } = await getCurrentContext();
        if (!userId || !teamId) throw new APIError("Unauthorized", 401, "UNAUTHORIZED");
        await authorizeRole(userId, teamId, TeamRole.MEMBER);
        if (!(await isOsmDiscoveryEnabled())) throw new APIError("OpenStreetMap discovery is not turned on.", 403, "FEATURE_DISABLED");

        const { isRateLimited } = osmDiscoveryLimiter.check(3, teamId);
        if (isRateLimited) throw new APIError("Too many searches. Please wait a minute.", 429, "RATE_LIMITED");

        const body = await req.json().catch(() => ({}));
        const result = await importOsmLeads({
            teamId,
            term: typeof body?.term === "string" ? body.term : "",
            city: typeof body?.city === "string" ? body.city : "",
            radiusKm: body?.radiusKm === undefined ? undefined : Number(body.radiusKm),
        });
        return NextResponse.json(result);
    } catch (error: any) {
        return handleAPIError(error);
    }
}
