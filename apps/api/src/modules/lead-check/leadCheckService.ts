import { createHash } from "node:crypto";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import { logger } from "@/lib/logger";
import { judgeLeadFit, NOUL_YES } from "@/lib/ai/jev";
import { checkLeadRules, LEAD_CHECK_VERSION, mustHavesOf, quoted, wantedTitles, type LeadRuleCheck } from "../../../../../packages/db/leadCheck";
import { leadFactsFrom, readIcpProfile } from "@/modules/icp-builder/service/icpFit";
import { CURRENT, DECISION, LEADS_WITH_AUDIENCE, OFFER_KEY, UP_TO_DATE } from "./leadCheckQuery";
import { wakeHeldWork } from "./leadGate";

// The lead check: works out Pass, Review or Reject for every lead whose campaign has an audience and saves it in
// LeadCheck. leadGate.ts reads it to hold a first message, for teams that have the switch on.
//
// One sweep finds the work itself, so the places that create or edit leads need no hook: a check records the
// updatedAt of the lead and the audience it was made from, and is due again once either is different. Its key
// holds which offer of the team Jev read, so a changed offer makes it due too.

const LEADS_PER_SWEEP = 200;
const JEV_PER_SWEEP = 50;
const JEV_AT_ONCE = 10;
/** How long a lead waits before Jev is asked again, and before a person gets it instead. */
const JEV_RETRY_MS = 15 * 60_000;
const JEV_GIVE_UP_MS = 24 * 60 * 60_000;

type DueRow = {
    leadId: string;
    teamId: string;
    icpId: string;
    jobTitle: string | null;
    location: string | null;
    domain: string | null;
    company: string | null;
    enrichedData: unknown;
    leadUpdatedAt: Date;
    icpUpdatedAt: Date;
    criteria: unknown;
    /** Team.aiConfig.companyProfile: what the team sells, from its reviewed website scan. */
    offer: unknown;
    offerKey: string;
    verdict: string | null;
    inputKey: string | null;
    waitingSince: Date | null;
};

type Outcome = Pick<LeadRuleCheck, "reason" | "label"> & { verdict: LeadRuleCheck["verdict"] | "WAITING"; waitingSince: Date | null };

/**
 * A person's remembered answer is missing: a sweep saved the verdict (k) and failed before settle. A sweep saves both
 * times equal; a person who takes back the answer for one lead changes updatedAt only, and that lead is left alone.
 */
const UNANSWERED = Prisma.sql`(${DECISION} IS NULL AND i."leadDecisions" -> k."label" IS NOT NULL AND k."updatedAt" = k."checkedAt")`;

/** Lead, audience and any earlier check, read in one statement so they belong together. Teams take turns, lead by lead: a large import holds up no one else. */
function findDue(now: Date) {
    return prisma.$queryRaw<DueRow[]>(Prisma.sql`
        SELECT l."id" AS "leadId", l."teamId", i."id" AS "icpId", l."jobTitle", l."location", l."domain", l."company", l."enrichedData",
               l."updatedAt" AS "leadUpdatedAt", i."updatedAt" AS "icpUpdatedAt", i."criteria",
               t."aiConfig"::jsonb -> 'companyProfile' AS "offer", ${OFFER_KEY} AS "offerKey",
               k."verdict", k."inputKey", k."waitingSince"
        ${LEADS_WITH_AUDIENCE}
        JOIN "Team" t ON t."id" = l."teamId"
        LEFT JOIN "LeadCheck" k ON k."leadId" = l."id" AND k."icpId" = i."id"
        WHERE k."id" IS NULL
           OR NOT ${UP_TO_DATE}
           OR ${UNANSWERED}
           OR (${DECISION} IS NULL AND split_part(k."inputKey", ':', 2) <> ${OFFER_KEY})
           OR (${DECISION} IS NULL AND k."verdict" = 'WAITING' AND k."checkedAt" < ${new Date(now.getTime() - JEV_RETRY_MS)})
        ORDER BY ROW_NUMBER() OVER (PARTITION BY l."teamId" ORDER BY k."checkedAt" ASC NULLS FIRST, l."id"), k."checkedAt" ASC NULLS FIRST, l."id"
        LIMIT ${LEADS_PER_SWEEP}`);
}

const clip = (value: string, max: number) => value.trim().slice(0, max);

/** What the team sells, in a few words; undefined when it never reviewed a website scan. */
function weSellFrom(offer: unknown): string | undefined {
    const { products_or_services: products, value_proposition: value } = (offer && typeof offer === "object" ? offer : {}) as Record<string, unknown>;
    const names = Array.isArray(products) ? products.filter((p): p is string => typeof p === "string" && !!p.trim()).slice(0, 5).map((p) => clip(p, 80)).join(", ") : "";
    return [names, typeof value === "string" ? clip(value, 300) : ""].filter(Boolean).join(". ") || undefined;
}

function read(row: DueRow) {
    const rules = checkLeadRules(row.criteria, row);
    const profile = readIcpProfile(row.criteria);
    const company = row.company?.trim();
    const facts = { ...leadFactsFrom(row), ...(company ? { company } : {}) };
    const hash = createHash("sha256").update(JSON.stringify([profile, mustHavesOf(row.criteria), facts])).digest("hex");
    return { row, rules, profile, facts, inputKey: `${LEAD_CHECK_VERSION}:${row.offerKey}:${hash}` };
}
type Read = ReturnType<typeof read>;

/** A reason not to contact a lead the rules passed, or null when Jev finds none. Throws when Jev gives no answer. */
async function challenge({ row, profile, facts }: Read): Promise<Pick<Outcome, "reason" | "label"> | null> {
    const title = facts.jobTitle ?? facts.department ?? facts.seniority;
    const weSell = weSellFrom(row.offer);
    const judged = await judgeLeadFit({
        person: {
            ...(title ? { jobTitle: clip(title, 200) } : {}),
            ...(facts.company ? { company: clip(facts.company, 200) } : {}),
            ...(facts.industry ? { industry: clip(facts.industry, 200) } : {}),
        },
        audience: { titles: wantedTitles(profile), industries: profile.industries },
        ...(weSell ? { weSell } : {}),
    }, row.teamId);
    if (judged.noSay >= NOUL_YES) return { reason: "jev_no_say", label: `Jev: this title has no say in buying${title ? `: ${quoted(title)}` : ""}` };
    if (profile.industries.length && judged.outsideIndustry >= NOUL_YES) return { reason: "jev_outside_industry", label: "Jev: the company is outside your target industry" };
    if (judged.sellerOrCompetitor >= NOUL_YES) return { reason: "jev_seller", label: "Jev: may be a seller, supplier or competitor" };
    return null;
}

/** No answer is never a yes: the lead waits, and after a day a person decides. */
function unanswered(row: DueRow, now: Date): Outcome {
    const since = (row.verdict === "WAITING" && row.waitingSince) || now;
    return now.getTime() - since.getTime() >= JEV_GIVE_UP_MS
        ? { verdict: "REVIEW", reason: "jev_no_answer", label: "No answer from Jev for a day", waitingSince: null }
        : { verdict: "WAITING", reason: "jev_waiting", label: "Waiting for Jev", waitingSince: since };
}

async function save({ row, rules, facts, inputKey }: Read, outcome: Outcome, now: Date): Promise<boolean> {
    const { teamId, leadId, icpId, leadUpdatedAt, icpUpdatedAt } = row;
    const data = {
        ...outcome,
        score: rules.score, known: rules.known, specified: rules.specified,
        facts: facts as Prisma.InputJsonObject,
        inputKey, leadUpdatedAt, icpUpdatedAt, checkedAt: now, updatedAt: now,
    };
    try {
        await prisma.leadCheck.upsert({
            where: { leadId_icpId: { leadId, icpId }, teamId },
            create: { teamId, leadId, icpId, ...data },
            update: data,
        });
        return true;
    } catch (error) {
        // The lead or the audience was deleted meanwhile, or the write failed: the next sweep sees what is left.
        logger.warn("[LeadCheck] Verdict not saved", { leadId, icpId, error: error instanceof Error ? error.message : String(error) });
        return false;
    }
}

/**
 * For leads whose verdict was just saved. A label a person decided for this audience is decided for them too: read
 * after the save, so a decision made during the sweep is not missed. Then the held messages of those that are Pass are due.
 */
async function settle(leads: { leadId: string; verdict: string | null }[], now: Date): Promise<void> {
    if (!leads.length) return;
    const decided = await prisma.$queryRaw<{ leadId: string; decision: string }[]>(Prisma.sql`
        UPDATE "LeadCheck" k
        SET "decision" = a."leadDecisions" -> k."label" ->> 'decision', "decidedLabel" = k."label", "decidedById" = a."leadDecisions" -> k."label" ->> 'byId',
            "decidedAt" = (a."leadDecisions" -> k."label" ->> 'at')::timestamp, "updatedAt" = ${now}
        FROM "ICP" a
        WHERE k."leadId" = ANY(${leads.map((l) => l.leadId)}) AND a."id" = k."icpId" AND a."teamId" = k."teamId"
          AND ${DECISION} IS NULL AND a."leadDecisions" -> k."label" IS NOT NULL AND ${CURRENT}
        RETURNING k."leadId", k."decision"`);
    const pass = [...leads.filter((l) => l.verdict === "PASS"), ...decided.filter((d) => d.decision === "PASS")].map((l) => l.leadId);
    if (pass.length) await wakeHeldWork(pass);
}

/** Checks the leads that are due. `checked` counts verdicts saved, `waiting` those still without Jev's answer. */
export async function runLeadChecks(now: Date = new Date()): Promise<{ checked: number; waiting: number }> {
    const passed: Read[] = [];
    const settled: { leadId: string; verdict: string | null }[] = [];
    let checked = 0;
    let waiting = 0;

    for (const row of await findDue(now)) {
        const lead = read(row);
        if (row.inputKey === lead.inputKey && row.verdict !== "WAITING") {
            // The lead or audience was saved without a change to anything the verdict is made from.
            await prisma.leadCheck.updateMany({
                where: { leadId: row.leadId, icpId: row.icpId, teamId: row.teamId, inputKey: lead.inputKey },
                data: { leadUpdatedAt: row.leadUpdatedAt, icpUpdatedAt: row.icpUpdatedAt, checkedAt: now, updatedAt: now },
            });
            settled.push(row);
        } else if (lead.rules.verdict !== "PASS") {
            if (await save(lead, { verdict: lead.rules.verdict, reason: lead.rules.reason, label: lead.rules.label, waitingSince: null }, now)) {
                checked++;
                settled.push({ leadId: row.leadId, verdict: lead.rules.verdict });
            }
        } else {
            passed.push(lead);
        }
    }
    await settle(settled, now);

    let answering = true;
    for (let from = 0; from < passed.length && (from < JEV_PER_SWEEP || !answering); from += JEV_AT_ONCE) {
        const group = passed.slice(from, from + JEV_AT_ONCE);
        const answers: PromiseSettledResult<Awaited<ReturnType<typeof challenge>>>[] = answering ? await Promise.allSettled(group.map(challenge)) : [];
        // When a whole group fails Jev is down, so the rest wait without a call each.
        if (answering) answering = answers.some((a) => a.status === "fulfilled");
        const answered: typeof settled = [];
        for (const [i, lead] of group.entries()) {
            const answer = answers[i];
            const outcome: Outcome = answer?.status === "fulfilled"
                ? { ...(answer.value ? { verdict: "REVIEW", ...answer.value } : { verdict: "PASS", reason: lead.rules.reason, label: lead.rules.label }), waitingSince: null }
                : unanswered(lead.row, now);
            if (!(await save(lead, outcome, now))) continue;
            checked++;
            if (outcome.verdict === "WAITING") waiting++;
            answered.push({ leadId: lead.row.leadId, verdict: outcome.verdict });
        }
        await settle(answered, now);
    }
    return { checked, waiting };
}
