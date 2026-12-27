import { NextRequest, NextResponse } from "next/server";
import { handleAPIError } from "@/lib/apiResponse";
import { GET as currentPlan } from "../billing/current-plan/route";
import { GET as needsYou } from "../dashboard/needs-you/route";
import { GET as edgeDetails } from "../edge/details/route";
import { GET as inboxCounts } from "../inbox/counts/route";
import { GET as notifications } from "../notifications/route";
import { GET as userTeams } from "../user/teams/route";

// What the frame around every signed-in page asks for when it loads, in one answer: each request costs the
// small web server more than the data does. Every part is that route's own answer, with its own checks, so
// one that fails does not take the others with it. /system/status is not here: it can wait seconds for
// other servers. The browser side is apps/web/src/lib/api/frameFetch.ts.
const PARTS: Record<string, (req: NextRequest) => Promise<Response>> = {
    "billing/current-plan": currentPlan,
    "dashboard/needs-you": needsYou,
    "edge/details": edgeDetails,
    "inbox/counts": inboxCounts,
    "notifications": notifications,
    "user/teams": userTeams,
};

export async function GET(req: NextRequest) {
    const parts = await Promise.all(Object.entries(PARTS).map(async ([name, get]) => {
        const answer = await get(req).catch(handleAPIError);
        return [name, { status: answer.status, body: await answer.json() }] as const;
    }));
    return NextResponse.json(Object.fromEntries(parts));
}
