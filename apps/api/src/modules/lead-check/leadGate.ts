import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import { LEADS_WITH_AUDIENCE, UP_TO_DATE, VERDICT } from "./leadCheckQuery";

// The lead gate. With the team's switch on (OrganizationPolicy.requiresLeadCheck), a lead that is not Pass gets no
// first message until a person says yes. The work is not lost: it stays in its queue and is due again at retryAt, or
// as soon as the lead becomes Pass (wakeHeldWork). A database error throws, so nothing is sent on an error.

/** Job.error and SequenceStepRun.errorCode of work the gate holds. */
export const LEAD_CHECK_HOLD = "LEAD_CHECK";

const HELD_RETRY_MS = 24 * 60 * 60_000;
/** The sweep that checks leads runs every 5 minutes. */
const WAITING_RETRY_MS = 10 * 60_000;
const WAKE_AT_ONCE = 500;

export type LeadHold = { go: false; retryAt: Date; reason: "LEAD_CHECK_HELD" | "LEAD_CHECK_WAITING" };

/**
 * We already messaged the lead (l), or the lead came to us: wrote, or filled in our form or lead ad. Read from the records
 * of what was sent and received, because a person can set Lead.status by hand and a mere profile visit changes it too.
 */
const CONTACTED = Prisma.sql`(
        EXISTS (SELECT 1 FROM "Email" e WHERE e."leadId" = l."id"
            AND e."status" IN ('sent', 'delivered', 'opened', 'clicked', 'replied', 'bounced', 'complained', 'unsubscribed'))
        OR EXISTS (SELECT 1 FROM "Message" m WHERE m."leadId" = l."id" AND m."status" <> 'draft' AND m."platform" <> 'INTERNAL_NOTE')
        OR EXISTS (SELECT 1 FROM "WhatsAppMessage" w WHERE w."leadId" = l."id" AND (w."direction" = 'INBOUND' OR w."status" <> 'failed'))
        OR EXISTS (SELECT 1 FROM "LeadActivity" a WHERE a."leadId" = l."id"
            AND (a."type" IN ('LINKEDIN_OUTREACH_DONE', 'LINKEDIN_INVITE_ACCEPTED') OR a."type" ~ '_(CONTACTED|REPLIED)$'
                OR (a."type" = 'LEAD_CAPTURED' AND a."channel" = 'FACEBOOK_LEADS')))
        OR l."source" = 'landing_page'
        -- A sign-up by a lead we already had keeps the source it had. The intake matches it by email in the same way.
        OR EXISTS (SELECT 1 FROM "LandingLead" f WHERE f."teamId" = l."teamId" AND lower(trim(f."email")) = lower(l."email"))
        -- A step a person did by hand and ticked off has no other record.
        OR EXISTS (SELECT 1 FROM "SequenceStepRun" r JOIN "SequenceStep" s ON s."id" = r."sequenceStepId"
            WHERE r."leadId" = l."id" AND r."status" = 'COMPLETED'
            AND replace(lower(s."stepType"), '-', '_') IN ('whatsapp', 'chat_message', 'li_invite', 'li_chat', 'li_voice')))`;

/** The leads that may not get a first message now. A lead whose team has the switch off, or without an audience, is never held. */
export async function heldLeads(leadIds: string[]): Promise<Map<string, LeadHold>> {
    if (!leadIds.length) return new Map();
    const rows = await prisma.$queryRaw<{ leadId: string; verdict: string | null }[]>(Prisma.sql`
        SELECT l."id" AS "leadId", ${VERDICT} AS "verdict"
        ${LEADS_WITH_AUDIENCE}
        JOIN "OrganizationPolicy" p ON p."organizationId" = l."teamId" AND p."requiresLeadCheck"
        LEFT JOIN "LeadCheck" k ON k."leadId" = l."id" AND k."icpId" = i."id" AND k."teamId" = l."teamId" AND ${UP_TO_DATE}
        WHERE l."id" = ANY(${leadIds}) AND ${VERDICT} IS DISTINCT FROM 'PASS' AND ${CONTACTED} IS NOT TRUE`);
    const now = Date.now();
    return new Map(rows.map(({ leadId, verdict }) => [leadId, verdict && verdict !== "WAITING"
        ? { go: false, reason: "LEAD_CHECK_HELD", retryAt: new Date(now + HELD_RETRY_MS) }
        : { go: false, reason: "LEAD_CHECK_WAITING", retryAt: new Date(now + WAITING_RETRY_MS) }]));
}

export async function leadGate({ leadId }: { leadId: string }): Promise<{ go: true } | LeadHold> {
    return (await heldLeads([leadId])).get(leadId) ?? { go: true };
}

/** Makes the held work of these leads due now. The gate looks at each lead again when it runs. */
export async function wakeHeldWork(leadIds: string[]): Promise<void> {
    const now = new Date();
    for (let from = 0; from < leadIds.length; from += WAKE_AT_ONCE) {
        const some = leadIds.slice(from, from + WAKE_AT_ONCE);
        await prisma.$executeRaw(Prisma.sql`
            UPDATE "Job" SET "processAt" = ${now}
            WHERE "status" = 'queued' AND "error" = ${LEAD_CHECK_HOLD} AND "payload" ->> 'leadId' = ANY(${some})`);
        await prisma.sequenceStepRun.updateMany({
            where: { status: "SCHEDULED", errorCode: LEAD_CHECK_HOLD, leadId: { in: some } },
            data: { scheduledAt: now },
        });
    }
}
