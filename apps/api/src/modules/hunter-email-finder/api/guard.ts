import { NextResponse } from "next/server";
import { TeamRole } from "@prisma/client";
import { forbiddenUnlessRole } from "@/lib/permissions";
import { checkRateLimit } from "@/lib/rateLimit";

// Each lookup spends the Hunter account's quota and costs no credits, so a team gets a daily allowance.
const LOOKUPS_PER_DAY = 100;

/** A response when this caller may not make a Hunter lookup now, otherwise null. */
export async function refusedLookup(userId: string, teamId: string): Promise<NextResponse | null> {
    const forbidden = await forbiddenUnlessRole(userId, teamId, TeamRole.MEMBER);
    if (forbidden) return forbidden;

    const limit = await checkRateLimit(teamId, { windowMs: 24 * 60 * 60 * 1000, maxRequests: LOOKUPS_PER_DAY }, "hunter-lookup");
    if (limit.allowed) return null;
    return NextResponse.json({ ok: false, error: "Your team has used today's email lookups. Try again tomorrow." }, { status: 429 });
}
