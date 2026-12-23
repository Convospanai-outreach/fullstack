import { Prisma } from "@prisma/client";
import { LEAD_CHECK_VERSION } from "../../../../../packages/db/leadCheck";

// Shared by the sweep, the report, the decisions and the gate, so all mean the same leads and the same "up to date".

/** Every lead (l) that has an audience (i): the one of its campaign. All three belong to one team. */
export const LEADS_WITH_AUDIENCE = Prisma.sql`
        FROM "Lead" l
        JOIN "Campaign" c ON c."id" = l."campaignId" AND c."teamId" = l."teamId"
        JOIN "ICP" i ON i."id" = c."icpId" AND i."teamId" = l."teamId"`;

/** Changes when what the team (t) sells changes: Jev reads it. The rest of Team.aiConfig does not count. */
export const OFFER_KEY = Prisma.sql`md5(concat(t."aiConfig"::jsonb #>> '{companyProfile,products_or_services}', '|', t."aiConfig"::jsonb #>> '{companyProfile,value_proposition}'))`;

/**
 * What a person decided for a checked lead (k), or null. An answer for one lead stays until it is undone. An answer for a
 * whole group is about its reason (the label): it no longer counts once an edit of the lead or the audience changes that.
 */
export const DECISION = Prisma.sql`(CASE WHEN k."decidedLabel" IS NULL OR k."decidedLabel" = k."label" THEN k."decision" END)`;

/** The check (k) was made from the lead and the audience as they are now, by the current rules, or a person decided this one lead. */
export const UP_TO_DATE = Prisma.sql`((k."decision" IS NOT NULL AND k."decidedLabel" IS NULL)
        OR (k."leadUpdatedAt" = l."updatedAt" AND k."icpUpdatedAt" = i."updatedAt" AND starts_with(k."inputKey", ${`${LEAD_CHECK_VERSION}:`})))`;

/** For an UPDATE of "LeadCheck" k: the check belongs to the audience the lead has now, and is up to date. */
export const CURRENT = Prisma.sql`EXISTS (SELECT 1 ${LEADS_WITH_AUDIENCE}
        WHERE l."id" = k."leadId" AND i."id" = k."icpId" AND l."teamId" = k."teamId" AND ${UP_TO_DATE})`;

/** What counts for a checked lead: what a person decided, else what the rules say. */
export const VERDICT = Prisma.sql`COALESCE(${DECISION}, k."verdict")`;
