import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { getCurrentContext } from "@/lib/auth";
import { authorizeRole, TeamRole } from "@/lib/permissions";
import { APIError, handleAPIError } from "@/lib/apiResponse";
import { importNetjanaContacts, netjanaConfigFor, searchFromIcp, searchNetjana } from "@/modules/netjana-data/netjanaData";
import { leadsAwaitingEmail } from "@/modules/netjana-data/findEmails";

// What the search form needs: whether NetJana is connected, the saved ICPs and the campaigns using them.
export async function GET(_req: Request) {
    try {
        const { userId, teamId } = await getCurrentContext();
        if (!userId || !teamId) throw new APIError("Unauthorized", 401, "UNAUTHORIZED");
        await authorizeRole(userId, teamId, TeamRole.MEMBER);
        if (!netjanaConfigFor(teamId)) return NextResponse.json({ connected: false });
        const [icps, campaigns] = await Promise.all([
            prisma.iCP.findMany({ where: { teamId }, select: { id: true, name: true, criteria: true }, orderBy: { createdAt: "desc" }, take: 50 }),
            prisma.campaign.findMany({ where: { teamId }, select: { id: true, name: true, icpId: true }, orderBy: { createdAt: "desc" }, take: 50 }),
        ]);
        return NextResponse.json({
            connected: true,
            icps: icps.map(({ id, name, criteria }) => ({ id, name, search: searchFromIcp(criteria) })),
            campaigns,
            missingEmail: (await leadsAwaitingEmail(teamId)).length,
        });
    } catch (error: any) {
        return handleAPIError(error);
    }
}

// action "preview" only reads. action "import" searches again and adds the matches; nothing is sent.
export async function POST(req: Request) {
    try {
        const { userId, teamId } = await getCurrentContext();
        if (!userId || !teamId) throw new APIError("Unauthorized", 401, "UNAUTHORIZED");
        await authorizeRole(userId, teamId, TeamRole.MEMBER);

        const body = await req.json().catch(() => ({}));
        const text = (value: unknown) => (typeof value === "string" ? value : "");
        const { total, contacts } = await searchNetjana(teamId, {
            industry: text(body?.industry),
            role: text(body?.role),
            location: text(body?.location),
        });
        const approved = contacts.filter((c) => c.review_status === "auto_approved");

        if (body?.action !== "import") {
            return NextResponse.json({
                total,
                fetched: contacts.length,
                ready: approved.length,
                needsReview: contacts.length - approved.length,
                missingEmail: contacts.filter((c) => !c.email).length,
                missingPhone: contacts.filter((c) => !c.phone).length,
                sample: contacts.slice(0, 25),
            });
        }

        const chosen = body?.includeNeedsReview === true ? contacts : approved;
        return NextResponse.json(await importNetjanaContacts(teamId, chosen, text(body?.campaignId) || undefined));
    } catch (error: any) {
        return handleAPIError(error);
    }
}
