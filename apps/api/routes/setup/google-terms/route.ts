import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getCurrentContextFromRequest } from "@/lib/auth";
import { checkTeamPermission, TeamRole } from "@/lib/permissions";
import { checkRateLimit } from "@/lib/rateLimit";
import { internalErrorMessage } from "@/lib/internalError";
import { connectGoogleSearch, googleTermsAuthUrl, GoogleTermsError, readSearchTerms, SITE_PATTERN } from "@/modules/onboarding/service/googleSearchTerms";

const REQUESTS_PER_HOUR = 60;
// First { code } to connect, then { sealed, site } to read one website's terms.
const bodySchema = z.union([
    z.object({ code: z.string().min(1).max(2000) }),
    z.object({ sealed: z.string().min(1).max(10_000), site: z.string().max(2000).regex(SITE_PATTERN) }),
]);

/** The signed-in team member, or the response that turns them away. */
async function memberOf(req: NextRequest) {
    const { userId, teamId } = await getCurrentContextFromRequest(req);
    if (!userId || !teamId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    if (!await checkTeamPermission(userId, teamId, TeamRole.MEMBER)) {
        return NextResponse.json({ error: "Insufficient permissions" }, { status: 403 });
    }
    return { userId, teamId };
}

export async function GET(req: NextRequest) {
    try {
        const owner = await memberOf(req);
        if (owner instanceof NextResponse) return owner;
        return NextResponse.json({ authUrl: googleTermsAuthUrl() });
    } catch (err) {
        return NextResponse.json({ error: internalErrorMessage(err) }, { status: 500 });
    }
}

export async function POST(req: NextRequest) {
    try {
        const owner = await memberOf(req);
        if (owner instanceof NextResponse) return owner;
        const body = bodySchema.safeParse(await req.json().catch(() => null));
        if (!body.success) return NextResponse.json({ error: "That request is not valid." }, { status: 400 });

        const limit = await checkRateLimit(owner.teamId, { windowMs: 60 * 60 * 1000, maxRequests: REQUESTS_PER_HOUR }, "setup-google-terms");
        if (!limit.allowed) return NextResponse.json({ error: "Too many tries. Wait an hour, or type your keywords." }, { status: 429 });

        if ("code" in body.data) return NextResponse.json(await connectGoogleSearch(body.data.code, owner));
        return NextResponse.json({ terms: await readSearchTerms(body.data.sealed, body.data.site, owner) });
    } catch (err) {
        // 422, never Google's own status: a 401 would read as "your session ended".
        if (err instanceof GoogleTermsError) return NextResponse.json({ error: err.message }, { status: 422 });
        return NextResponse.json({ error: internalErrorMessage(err) }, { status: 500 });
    }
}
