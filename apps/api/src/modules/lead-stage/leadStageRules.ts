import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import { logger } from "@/lib/logger";
import { leadScoringService } from "@/modules/scoring/service/LeadScoringService";
import { STAGE_CHANGED } from "../../../../../packages/db/leadStage";
import { evidenceFor, leadsToRate, type RatedLead } from "./leadEvidence";
import { decideStage, type StageDecision } from "./leadPoints";
import { usesStageRules } from "./leadStage";

// The stage rules over a whole team: the worker's sweep, the preview in Settings, and what the board and the lead page show.

const PAGE = 500;
const AT_ONCE = 10;
/** The sweep stops here, so it does not take the worker's time for long, and goes on from the same lead next time. */
const SWEEP_MS = 20_000;
/** A lead whose move up was not confirmed waits this long, unless its points change. Jev may not have answered. */
const ASK_AGAIN_MS = 60 * 60_000;
const MOVES_SHOWN = 50;
export const QUIET_DAYS = 14;

/** The last lead looked at, for a team whose pass did not end. */
const resumeAfter = new Map<string, string>();
/** The team the next sweep starts with. */
let stoppedAt = "";

async function rate(leads: RatedLead[], now: Date): Promise<{ lead: RatedLead; decision: StageDecision }[]> {
    const evidence = await evidenceFor(leads.map((lead) => lead.id));
    return leads.map((lead) => ({ lead, decision: decideStage(lead, evidence.get(lead.id)!, now) }));
}

function isDue({ lead, decision }: { lead: RatedLead; decision: StageDecision }, now: Date): boolean {
    if (decision.points !== lead.leadScore) return true;
    if (!decision.step) return false;
    const asksJev = decision.step.cause === "POINTS" && lead.pipelineState !== "HOT" && decision.step.to !== "COLD";
    return !asksJev || !lead.lastScoredAt || now.getTime() - lead.lastScoredAt.getTime() >= ASK_AGAIN_MS;
}

/**
 * Raises and cools leads for the teams with the switch on, as points come in and fade. `scored` counts the leads whose
 * points or stage no longer fit; LeadScoringService writes them, and asks Jev before a move up.
 */
export async function runStageRules(now: Date = new Date()): Promise<{ scored: number }> {
    const policies = await prisma.organizationPolicy.findMany({ where: { usesStageRules: true }, select: { organizationId: true }, orderBy: { organizationId: "asc" } });
    const teams = policies.map((policy) => policy.organizationId);
    const first = Math.max(0, teams.indexOf(stoppedAt));
    const stopAt = Date.now() + SWEEP_MS;
    stoppedAt = "";
    let scored = 0;
    for (const teamId of [...teams.slice(first), ...teams.slice(0, first)]) {
        try {
            scored += await rateTeam(teamId, now, stopAt);
        } catch (error) {
            // From its first lead again next time, after the other teams.
            resumeAfter.delete(teamId);
            logger.warn("[StageRules] Team skipped", { teamId, error: error instanceof Error ? error.message : String(error) });
        }
        if (Date.now() >= stopAt) {
            stoppedAt = resumeAfter.has(teamId) ? teamId : teams[(teams.indexOf(teamId) + 1) % teams.length]!;
            break;
        }
    }
    return { scored };
}

/** One team, from where the last sweep stopped. Out of time or not, it gets at least one group of leads further. */
async function rateTeam(teamId: string, now: Date, stopAt: number): Promise<number> {
    let scored = 0;
    for (;;) {
        const page = await leadsToRate(teamId, resumeAfter.get(teamId) ?? "", PAGE);
        const due = (await rate(page, now)).filter((rated) => isDue(rated, now)).map(({ lead }) => lead.id);
        for (let i = 0; i < due.length; i += AT_ONCE) {
            const some = due.slice(i, i + AT_ONCE);
            await Promise.all(some.map(score));
            scored += some.length;
            resumeAfter.set(teamId, some.at(-1)!);
            if (Date.now() >= stopAt && i + AT_ONCE < due.length) return scored;
        }
        if (page.length < PAGE) {
            resumeAfter.delete(teamId);
            return scored;
        }
        resumeAfter.set(teamId, page.at(-1)!.id);
        if (Date.now() >= stopAt) return scored;
    }
}

async function score(leadId: string): Promise<void> {
    try {
        await leadScoringService.scoreAndPersist(leadId);
    } catch (error) {
        logger.warn("[StageRules] Lead not scored", { leadId, error: error instanceof Error ? error.message : String(error) });
    }
}

type Counts = { COLD: number; WARM: number; HOT: number };

/** What the rules would change now. Asks nobody and writes nothing. */
export async function previewStageRules(teamId: string, now: Date = new Date()) {
    const [rulesOn, stages] = await Promise.all([
        usesStageRules(teamId),
        prisma.lead.groupBy({ by: ["pipelineState"], where: { teamId, pipelineState: { in: ["COLD", "WARM", "HOT"] } }, _count: { _all: true } }),
    ]);
    const before: Counts = { COLD: 0, WARM: 0, HOT: 0 };
    for (const stage of stages) before[stage.pipelineState as keyof Counts] = stage._count._all;

    const after = { ...before };
    const moves: { leadId: string; name: string | null; company: string | null; from: string; to: string; points: number; why: string }[] = [];
    let moveCount = 0;
    let unknownOrigin = 0;
    for (let last = "", more = true; more;) {
        const page = await leadsToRate(teamId, last, PAGE);
        for (const { lead, decision } of await rate(page, now)) {
            if (decision.unknownOrigin) unknownOrigin++;
            if (!decision.step) continue;
            moveCount++;
            after[lead.pipelineState as keyof Counts]--;
            after[decision.target as keyof Counts]++;
            if (moves.length < MOVES_SHOWN) {
                moves.push({ leadId: lead.id, name: lead.fullName, company: lead.company, from: lead.pipelineState, to: decision.target, points: decision.points, why: decision.step.why });
            }
        }
        more = page.length === PAGE;
        last = page.at(-1)?.id ?? "";
    }
    return { rulesOn, now: before, then: after, moveCount, moves, unknownOrigin };
}

/** Hot leads that did nothing for two weeks. An interested reply does not cool down, so a person should look. */
export async function quietLeads(teamId: string, now: Date = new Date()): Promise<{ leadId: string; quietDays: number }[]> {
    const hot = await prisma.$queryRaw<{ leadId: string; last: Date }[]>(Prisma.sql`
        SELECT l."id" AS "leadId", GREATEST(
            COALESCE(l."pipelineStateChangedAt", l."createdAt"),
            (SELECT max(m."createdAt") FROM "Message" m WHERE m."leadId" = l."id" AND m."direction" = 'INBOUND'),
            (SELECT max(w."createdAt") FROM "WhatsAppMessage" w WHERE w."leadId" = l."id" AND w."direction" = 'INBOUND'),
            (SELECT max(e."clickedAt") FROM "Email" e WHERE e."leadId" = l."id"),
            (SELECT max(a."createdAt") FROM "LeadActivity" a WHERE a."leadId" = l."id" AND (a."type" ~ '_REPLIED$' OR a."type" = 'LINKEDIN_INVITE_ACCEPTED'))
        ) AS "last"
        FROM "Lead" l WHERE l."teamId" = ${teamId} AND l."pipelineState" = 'HOT'`);
    return hot
        .map(({ leadId, last }) => ({ leadId, quietDays: Math.floor((now.getTime() - last.getTime()) / 86_400_000) }))
        .filter((lead) => lead.quietDays >= QUIET_DAYS);
}

/** Why the lead is in its stage, as logged. Null when the log does not say. */
export async function stageReason(leadId: string, current: string) {
    const last = await prisma.leadActivity.findFirst({
        where: { leadId, type: STAGE_CHANGED },
        orderBy: { createdAt: "desc" },
        select: { createdAt: true, metadata: true },
    });
    const move = last?.metadata as { to?: string; cause?: string; why?: string } | null | undefined;
    return last && move?.to === current ? { current, changedAt: last.createdAt, cause: move.cause, why: move.why } : null;
}
