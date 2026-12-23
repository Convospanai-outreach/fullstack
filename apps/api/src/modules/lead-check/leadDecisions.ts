import { Prisma } from "@prisma/client";
import { APIError } from "@/lib/apiResponse";
import { prisma } from "@/lib/db";
import { AuditService } from "@/modules/audit/auditService";
import { namesValue } from "../../../../../packages/db/leadCheck";
import { CURRENT, DECISION } from "./leadCheckQuery";
import type { RememberedDecision } from "./leadCheckReport";
import { wakeHeldWork } from "./leadGate";

// A person decides leads the rules did not pass: a whole group (one audience, one label) or single leads of it.
// The decision wins over the verdict. A label that names a value is also remembered for later leads (settle in
// leadCheckService.ts).

const REMEMBERED_MAX = 500;

export interface LeadDecision {
    teamId: string;
    userId: string;
    icpId: string;
    label: string;
    verdict?: "REVIEW" | "REJECT";
    /** null gives the leads back to the rules. */
    decision: "PASS" | "REJECT" | null;
    /** Only these leads; never remembered. */
    leadIds?: string[];
}

/**
 * Puts the answer on the audience, or takes it off. One statement, so two people deciding at once both count. The
 * first answer for a label stands until it is undone: a different one is refused, else the leads there now would keep
 * the first and later ones get the second.
 * updatedAt stays: a new one would send every lead of the audience back to be checked.
 */
async function remember({ teamId, icpId, label }: LeadDecision, answer: RememberedDecision | null): Promise<boolean> {
    const changed = await prisma.$executeRaw(answer
        ? Prisma.sql`
            UPDATE "ICP" SET "leadDecisions" = "leadDecisions" || jsonb_build_object(${label}::text, ${JSON.stringify(answer)}::jsonb)
            WHERE "id" = ${icpId} AND "teamId" = ${teamId}
              AND CASE WHEN "leadDecisions" -> ${label}::text IS NOT NULL THEN "leadDecisions" -> ${label}::text ->> 'decision' = ${answer.decision}
                       ELSE (SELECT COUNT(*) FROM jsonb_object_keys("leadDecisions")) < ${REMEMBERED_MAX} END`
        : Prisma.sql`
            UPDATE "ICP" SET "leadDecisions" = "leadDecisions" - ${label}::text
            WHERE "id" = ${icpId} AND "teamId" = ${teamId} AND "leadDecisions" -> ${label}::text IS NOT NULL`);
    if (answer && !changed) {
        const icp = await prisma.iCP.findFirst({ where: { id: icpId, teamId }, select: { leadDecisions: true } });
        const given = (icp?.leadDecisions as Record<string, RememberedDecision> | undefined)?.[label];
        if (given && given.decision !== answer.decision) {
            throw new APIError("Someone already gave another answer for this group. Reload the page. To change it, undo it under Decided first.", 409, "ALREADY_DECIDED");
        }
    }
    return changed > 0;
}

export async function decideLeads(input: LeadDecision): Promise<{ changed: number; remembered: boolean }> {
    const { teamId, userId, icpId, label, verdict, decision, leadIds } = input;
    const now = new Date();

    // The audience first: a lead the sweep saves meanwhile then either gets this answer there or is changed below.
    const audienceChanged = !leadIds && namesValue(label)
        && await remember(input, decision && { decision, byId: userId, at: now.toISOString() });
    const remembered = audienceChanged && decision !== null;

    const given = Prisma.sql`k."label" = ${label} AND ${DECISION} IS DISTINCT FROM ${decision}`;
    const which = [
        Prisma.sql`k."teamId" = ${teamId} AND k."icpId" = ${icpId}`,
        // Undoing a group's answer also takes it off leads that have another reason meanwhile: it would count again
        // once their old reason is back.
        decision || leadIds ? given : Prisma.sql`((${given}) OR k."decidedLabel" = ${label})`,
        ...(leadIds ? [Prisma.sql`k."leadId" = ANY(${leadIds})`] : []),
        ...(decision ? [verdict ? Prisma.sql`k."verdict" = ${verdict}` : Prisma.sql`k."verdict" IN ('REVIEW', 'REJECT')`] : []),
        // A group is what the page showed: leads nobody decided, with a reason that still holds.
        ...(decision && !leadIds ? [Prisma.sql`${DECISION} IS NULL AND ${CURRENT}`] : []),
    ];
    const leads = await prisma.$queryRaw<{ leadId: string; label: string }[]>(Prisma.sql`
        UPDATE "LeadCheck" k
        SET "decision" = ${decision}, "decidedLabel" = ${decision && !leadIds ? label : null}, "decidedById" = ${decision && userId}, "decidedAt" = ${decision && now}, "updatedAt" = ${now}
        WHERE ${Prisma.join(which, " AND ")}
        RETURNING k."leadId", k."label"`);
    const changed = leads.filter((l) => l.label === label).length;

    if (decision === "PASS") await wakeHeldWork(leads.map((l) => l.leadId));
    if (leads.length || audienceChanged) {
        await AuditService.log(teamId, userId, "LEAD_CHECK_DECISION", "ICP", icpId, { label, decision, changed, remembered, ...(leadIds ? { leadIds } : {}) });
    }
    return { changed, remembered };
}
