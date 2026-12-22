import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import { LEADS_WITH_AUDIENCE, UP_TO_DATE } from "./leadCheckQuery";

// What the lead check would do to a team's leads: read only, for judging the rules before they block anything.
// A verdict made from an older version of the lead or the audience counts as not checked yet.

const REASONS = 100;
const SAMPLE = 50;

export interface LeadCheckReport {
    audiences: { id: string; name: string }[];
    /** Leads in campaigns with an audience, by verdict; NOT_CHECKED until the sweep reaches them. */
    verdicts: { verdict: string; count: number }[];
    /** The same leads by reason, largest group first. */
    reasons: { verdict: string; label: string; count: number }[];
    /** Checks to read by hand, picked at random but the same ones every time. */
    sample: { id: string; jobTitle: string | null; company: string | null; location: string | null; verdict: string; label: string }[];
}

export async function leadCheckReport(teamId: string, icpId?: string): Promise<LeadCheckReport> {
    const leads = Prisma.sql`
        ${LEADS_WITH_AUDIENCE}
        LEFT JOIN "LeadCheck" k ON k."leadId" = l."id" AND k."icpId" = i."id" AND k."teamId" = l."teamId" AND ${UP_TO_DATE}
        WHERE l."teamId" = ${teamId} ${icpId ? Prisma.sql`AND i."id" = ${icpId}` : Prisma.empty}`;
    const [audiences, verdicts, reasons, sample] = await Promise.all([
        prisma.iCP.findMany({ where: { teamId, campaigns: { some: {} } }, select: { id: true, name: true }, orderBy: { name: "asc" } }),
        prisma.$queryRaw<LeadCheckReport["verdicts"]>(Prisma.sql`
            SELECT COALESCE(k."verdict", 'NOT_CHECKED') AS "verdict", COUNT(*)::int AS "count" ${leads}
            GROUP BY 1 ORDER BY 2 DESC, 1`),
        prisma.$queryRaw<LeadCheckReport["reasons"]>(Prisma.sql`
            SELECT k."verdict", k."label", COUNT(*)::int AS "count" ${leads} AND k."id" IS NOT NULL
            GROUP BY 1, 2 ORDER BY 3 DESC, 1, 2 LIMIT ${REASONS}`),
        prisma.$queryRaw<LeadCheckReport["sample"]>(Prisma.sql`
            SELECT k."id", k."facts" ->> 'jobTitle' AS "jobTitle", k."facts" ->> 'company' AS "company", k."facts" ->> 'location' AS "location",
                   k."verdict", k."label" ${leads} AND k."verdict" IN ('PASS', 'REVIEW', 'REJECT')
            ORDER BY md5(k."id") LIMIT ${SAMPLE}`),
    ]);
    return { audiences, verdicts, reasons, sample };
}
