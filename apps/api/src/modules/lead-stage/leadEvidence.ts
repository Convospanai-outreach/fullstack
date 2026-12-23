import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import { STAGE_CHANGED } from "../../../../../packages/db/leadStage";
import { MIN_CLICK_SECONDS, type Evidence } from "./leadPoints";

// Reads what a lead did from the records of it. The rules for what that is worth are in leadPoints.ts.

/** The lead (l) filled in our form or lead ad. Not true may also be NULL: write IS TRUE or IS NOT TRUE. */
export const FILLED_IN_FORM = Prisma.sql`(
        l."source" = 'landing_page'
        OR EXISTS (SELECT 1 FROM "LeadActivity" a WHERE a."leadId" = l."id" AND a."type" = 'LEAD_CAPTURED' AND a."channel" = 'FACEBOOK_LEADS')
        -- A sign-up by a lead we already had keeps the source it had. The intake matches it by email in the same way.
        OR EXISTS (SELECT 1 FROM "LandingLead" f WHERE f."teamId" = l."teamId" AND lower(trim(f."email")) = lower(l."email")))`;

const COMPANY_SIGNALS = "netjana-intel";
const INVITE_ACCEPTED = "LINKEDIN_INVITE_ACCEPTED";
/** The API logs CLICK, the web app's tracking link CLICKED. */
const CLICK_EVENTS = ["CLICK", "CLICKED"];

/** Whole seconds from sending to a click. An email written as a draft keeps the time of the draft; its SENT event has the real one. */
export function secondsAfterSend(at: Date, email: { createdAt: Date }, sent?: { createdAt: Date } | null): number {
    return Math.round((at.getTime() - (sent ?? email).createdAt.getTime()) / 1000);
}

/** The same bar as shouldQueueNetjanaFollowup: a signal strong and safe enough to act on. */
function isStrongSignal(metadata: Prisma.JsonValue): boolean {
    const signal = metadata as { safeForAutomation?: unknown; temperatureBand?: unknown; strengthPercent?: unknown } | null;
    return signal?.safeForAutomation === true && (signal.temperatureBand === "HOT" || Number(signal.strengthPercent) >= 75);
}

export type RatedLead = { id: string; pipelineState: string; status: string | null; leadScore: number; lastScoredAt: Date | null; fullName: string | null; company: string | null };

/** The next leads, by id, that have points, evidence for points, or a stage that may cool. The others are Cold with nothing to count. */
export async function leadsToRate(teamId: string, after: string, take: number): Promise<RatedLead[]> {
    return prisma.$queryRaw<RatedLead[]>(Prisma.sql`
        SELECT l."id", l."pipelineState", l."status", l."leadScore", l."lastScoredAt", l."fullName", l."company"
        FROM "Lead" l
        WHERE l."teamId" = ${teamId} AND l."pipelineState" IN ('COLD', 'WARM', 'HOT') AND l."id" > ${after}
          AND (l."pipelineState" <> 'COLD' OR l."leadScore" <> 0 OR ${FILLED_IN_FORM}
            OR EXISTS (SELECT 1 FROM "Email" e WHERE e."leadId" = l."id" AND e."clickedAt" IS NOT NULL)
            OR EXISTS (SELECT 1 FROM "LeadActivity" b WHERE b."leadId" = l."id" AND b."type" = ${INVITE_ACCEPTED})
            OR EXISTS (SELECT 1 FROM "ShadowSignal" s WHERE s."leadId" = l."id" AND s."source" = ${COMPANY_SIGNALS}))
        ORDER BY l."id" LIMIT ${take}`);
}

export async function evidenceFor(leadIds: string[]): Promise<Map<string, Evidence>> {
    const found = new Map<string, Evidence>(leadIds.map((id) => [id, { clicks: [], invitationAt: null, signalAt: null, form: false, moves: [] }]));
    if (!leadIds.length) return found;
    const [emails, activities, signals, forms] = await Promise.all([
        prisma.email.findMany({
            where: { leadId: { in: leadIds }, clickedAt: { not: null } },
            select: { leadId: true, createdAt: true, clickedAt: true, events: { where: { type: { in: [...CLICK_EVENTS, "SENT"] } }, select: { type: true, createdAt: true } } },
        }),
        prisma.leadActivity.findMany({
            where: { leadId: { in: leadIds }, type: { in: [INVITE_ACCEPTED, STAGE_CHANGED] } },
            select: { leadId: true, type: true, metadata: true, createdAt: true },
            orderBy: { createdAt: "asc" },
        }),
        prisma.shadowSignal.findMany({
            where: { leadId: { in: leadIds }, source: COMPANY_SIGNALS },
            select: { leadId: true, metadata: true, createdAt: true },
            orderBy: { createdAt: "asc" },
        }),
        prisma.$queryRaw<{ id: string }[]>(Prisma.sql`SELECT l."id" FROM "Lead" l WHERE l."id" = ANY(${leadIds}) AND ${FILLED_IN_FORM} IS TRUE`),
    ]);

    for (const email of emails) {
        // clickedAt is the first click of any kind. When that was a mail scanner, a person's click is among the events.
        const sent = email.events.find((event) => event.type === "SENT");
        const first = [email.clickedAt!, ...email.events.filter((event) => event.type !== "SENT").map((event) => event.createdAt)]
            .map((at) => ({ at, secondsAfterSend: secondsAfterSend(at, email, sent) }))
            .filter((click) => click.secondsAfterSend >= MIN_CLICK_SECONDS)
            .sort((a, b) => a.secondsAfterSend - b.secondsAfterSend)[0];
        if (first) found.get(email.leadId!)?.clicks.push(first);
    }
    for (const activity of activities) {
        const evidence = found.get(activity.leadId);
        if (activity.type === STAGE_CHANGED) evidence?.moves.push(activity.metadata as Evidence["moves"][number]);
        else if (evidence) evidence.invitationAt = activity.createdAt;
    }
    for (const signal of signals) {
        const evidence = found.get(signal.leadId!);
        if (evidence && isStrongSignal(signal.metadata)) evidence.signalAt = signal.createdAt;
    }
    for (const { id } of forms) found.get(id)!.form = true;
    return found;
}
