import { Prisma } from "@prisma/client";
import { LEAD_CHECK_VERSION } from "../../../../../packages/db/leadCheck";

// Shared by the sweep and the report, so both mean the same leads and the same "up to date".

/** Every lead (l) that has an audience (i): the one of its campaign. All three belong to one team. */
export const LEADS_WITH_AUDIENCE = Prisma.sql`
        FROM "Lead" l
        JOIN "Campaign" c ON c."id" = l."campaignId" AND c."teamId" = l."teamId"
        JOIN "ICP" i ON i."id" = c."icpId" AND i."teamId" = l."teamId"`;

/** Changes when what the team (t) sells changes: Jev reads it. The rest of Team.aiConfig does not count. */
export const OFFER_KEY = Prisma.sql`md5(concat(t."aiConfig"::jsonb #>> '{companyProfile,products_or_services}', '|', t."aiConfig"::jsonb #>> '{companyProfile,value_proposition}'))`;

/** The check (k) was made from the lead and the audience as they are now, by the current rules. */
export const UP_TO_DATE = Prisma.sql`(k."leadUpdatedAt" = l."updatedAt" AND k."icpUpdatedAt" = i."updatedAt" AND starts_with(k."inputKey", ${`${LEAD_CHECK_VERSION}:`}))`;
