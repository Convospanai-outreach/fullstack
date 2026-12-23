import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import { namesTitle } from "../../../../../packages/db/leadCheck";
import { DECISION, LEADS_WITH_AUDIENCE, UP_TO_DATE, VERDICT } from "./leadCheckQuery";

// What the lead check says about a team's leads, and the groups a person can decide (leadDecisions.ts).
// A verdict made from an older version of the lead or the audience counts as not checked yet.

const REASONS = 100;
const SAMPLE = 50;
/** How many groups, and leads of one group, are listed at first. */
const LISTED = 100;

/** How many to list: the first hundred, or what "Show more" on the page asks for. */
export const listLimit = (asked: string | null) => Math.min(Math.max(Math.trunc(Number(asked)) || 0, LISTED), 5000);

/** A person's answer for a label, on ICP.leadDecisions. */
export type RememberedDecision = { decision: "PASS" | "REJECT"; byId: string; at: string };

export interface LeadCheckReport {
    /** The team's switch: a first message waits until its lead is Pass. */
    gateOn: boolean;
    audiences: { id: string; name: string }[];
    /** Leads in campaigns with an audience, by verdict; NOT_CHECKED until the sweep reaches them. */
    verdicts: { verdict: string; count: number }[];
    /** The same leads by reason, largest group first. */
    reasons: { verdict: string; label: string; count: number }[];
    /** Checks to read by hand, picked at random but the same ones every time. */
    sample: { id: string; jobTitle: string | null; company: string | null; location: string | null; verdict: string; label: string }[];
    /** Leads nobody decided yet. `engaged` counts those that already show interest. */
    groups: { icpId: string; audience: string; verdict: "REVIEW" | "REJECT"; label: string; count: number; engaged: number }[];
    /** What people decided. `remembered` ones also decide later leads, so they are listed without any lead too. */
    decided: { icpId: string; audience: string; label: string; decision: "PASS" | "REJECT"; by: string | null; count: number; remembered: boolean }[];
    /** Audiences in a campaign that name no job title: their leads cannot be checked. */
    notReady: { icpId: string; audience: string }[];
}

export interface LeadCheckGroupLeads {
    total: number;
    leads: { leadId: string; fullName: string | null; jobTitle: string | null; company: string | null; location: string | null; stage: string }[];
}

const ENGAGED = Prisma.sql`l."pipelineState" IN ('WARM', 'HOT')`;
const UNDECIDED = Prisma.sql`${DECISION} IS NULL AND k."verdict" IN ('REVIEW', 'REJECT')`;

/** The team's leads (l) with their audience (i) and up to date check (k, null when there is none). */
const teamLeads = (teamId: string, icpId?: string) => Prisma.sql`
        ${LEADS_WITH_AUDIENCE}
        LEFT JOIN "LeadCheck" k ON k."leadId" = l."id" AND k."icpId" = i."id" AND k."teamId" = l."teamId" AND ${UP_TO_DATE}
        WHERE l."teamId" = ${teamId} ${icpId ? Prisma.sql`AND i."id" = ${icpId}` : Prisma.empty}`;

export async function leadCheckReport(teamId: string, icpId?: string, groupLimit = LISTED): Promise<LeadCheckReport> {
    const leads = teamLeads(teamId, icpId);
    const [policy, icps, verdicts, reasons, sample, groups, decidedLeads] = await Promise.all([
        prisma.organizationPolicy.findUnique({ where: { organizationId: teamId }, select: { requiresLeadCheck: true } }),
        prisma.iCP.findMany({ where: { teamId, campaigns: { some: {} } }, select: { id: true, name: true, criteria: true, leadDecisions: true }, orderBy: { name: "asc" } }),
        prisma.$queryRaw<LeadCheckReport["verdicts"]>(Prisma.sql`
            SELECT COALESCE(${VERDICT}, 'NOT_CHECKED') AS "verdict", COUNT(*)::int AS "count" ${leads}
            GROUP BY 1 ORDER BY 2 DESC, 1`),
        prisma.$queryRaw<LeadCheckReport["reasons"]>(Prisma.sql`
            SELECT ${VERDICT} AS "verdict", k."label", COUNT(*)::int AS "count" ${leads} AND k."id" IS NOT NULL
            GROUP BY 1, 2 ORDER BY 3 DESC, 1, 2 LIMIT ${REASONS}`),
        prisma.$queryRaw<LeadCheckReport["sample"]>(Prisma.sql`
            SELECT k."id", k."facts" ->> 'jobTitle' AS "jobTitle", k."facts" ->> 'company' AS "company", k."facts" ->> 'location' AS "location",
                   ${VERDICT} AS "verdict", k."label" ${leads} AND ${VERDICT} IN ('PASS', 'REVIEW', 'REJECT')
            ORDER BY md5(k."id") LIMIT ${SAMPLE}`),
        prisma.$queryRaw<LeadCheckReport["groups"]>(Prisma.sql`
            SELECT i."id" AS "icpId", i."name" AS "audience", k."verdict", k."label", COUNT(*)::int AS "count", COUNT(*) FILTER (WHERE ${ENGAGED})::int AS "engaged"
            ${leads} AND ${UNDECIDED}
            GROUP BY i."id", k."verdict", k."label"
            ORDER BY COUNT(*) FILTER (WHERE ${ENGAGED}) > 0 DESC, k."verdict" = 'REVIEW' DESC, COUNT(*) DESC, k."label", i."id" LIMIT ${groupLimit}`),
        prisma.$queryRaw<{ icpId: string; label: string; decision: "PASS" | "REJECT"; byId: string | null; count: number }[]>(Prisma.sql`
            SELECT i."id" AS "icpId", k."label", k."decision", (array_agg(k."decidedById" ORDER BY k."decidedAt" DESC))[1] AS "byId", COUNT(*)::int AS "count"
            ${leads} AND ${DECISION} IS NOT NULL
            GROUP BY i."id", k."label", k."decision" ORDER BY MAX(k."decidedAt") DESC, k."label"`),
    ]);

    const shown = icps.filter((icp) => !icpId || icp.id === icpId);
    const remembered = shown.flatMap((icp) => Object.entries(icp.leadDecisions as Record<string, RememberedDecision>)
        .map(([label, { decision, byId }]) => ({ icpId: icp.id, label, decision, byId, count: 0 })));
    const same = (a: { icpId: string; label: string; decision: string }) => (b: typeof a) => a.icpId === b.icpId && a.label === b.label && a.decision === b.decision;
    const decided = [...decidedLeads, ...remembered.filter((r) => !decidedLeads.some(same(r)))];
    const byIds = [...new Set(decided.flatMap((d) => d.byId ?? []))];
    const people = byIds.length ? await prisma.user.findMany({ where: { id: { in: byIds } }, select: { id: true, name: true, email: true } }) : [];
    const names = new Map(people.map((p) => [p.id, p.name || p.email]));
    const audience = new Map(icps.map((icp) => [icp.id, icp.name]));

    return {
        gateOn: policy?.requiresLeadCheck ?? false,
        audiences: icps.map(({ id, name }) => ({ id, name })),
        verdicts, reasons, sample, groups,
        decided: decided.map(({ byId, ...d }) => ({ ...d, audience: audience.get(d.icpId) ?? "", by: (byId && names.get(byId)) || null, remembered: remembered.some(same(d)) })),
        notReady: shown.filter((icp) => !namesTitle(icp.criteria)).map((icp) => ({ icpId: icp.id, audience: icp.name })),
    };
}

/** The leads of one group nobody decided yet: how many, and the first of them, those that show interest first. */
export async function leadCheckGroupLeads(teamId: string, group: { icpId: string; verdict: "REVIEW" | "REJECT"; label: string }, limit = LISTED): Promise<LeadCheckGroupLeads> {
    const rows = await prisma.$queryRaw<(LeadCheckGroupLeads["leads"][number] & { total: number })[]>(Prisma.sql`
        SELECT l."id" AS "leadId", l."fullName", l."jobTitle", l."company", l."location", l."pipelineState" AS "stage", COUNT(*) OVER ()::int AS "total"
        ${teamLeads(teamId, group.icpId)} AND ${UNDECIDED} AND k."verdict" = ${group.verdict} AND k."label" = ${group.label}
        ORDER BY ${ENGAGED} DESC, l."createdAt" DESC, l."id" LIMIT ${limit}`);
    return { total: rows[0]?.total ?? 0, leads: rows.map(({ total: _total, ...lead }) => lead) };
}
