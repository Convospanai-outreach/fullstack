import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import { toPlainText } from "@/modules/inbox/actionInboxService";
import type { CheckReason } from "./copyProvenance";

// What the message check (messageCheck.ts) said about a team's AI messages. Read only.

const DAYS = 30;
const SAMPLES = 10;
const SAMPLE_CHARS = 280;

export interface MessageCheckReport {
    /** The team's switch: a message that fails its check waits for a person. */
    checksOn: boolean;
    /** Without the key the second check never answers, so nothing can be fully checked. */
    ready: boolean;
    /** Messages of the last 30 days with a saved check. */
    checked: number;
    /** Those that did not pass: something was found, or the second check did not answer. */
    held: number;
    /** Over the held ones, largest first; a message may count under several. */
    reasons: { reason: CheckReason; count: number }[];
    /** The newest ones where something was found and there is still text; a deleted lead's email has none. */
    samples: { leadId: string | null; name: string | null; channel: "EMAIL" | "LINKEDIN"; subject: string | null; text: string; reasons: CheckReason[]; at: string }[];
}

/**
 * The team's checked messages, each once. A held message is in its approval; once a person approved it, it is also in the
 * Email or Message it was sent as, marked approved, so those are left out. A deleted lead's email keeps only its campaign.
 */
const checkedMessages = (teamId: string, since: Date) => Prisma.sql`
    WITH messages AS (
        SELECT l."id" AS "leadId", l."fullName" AS "name", CASE WHEN a."payload" ->> 'channel' = 'EMAIL' THEN 'EMAIL' ELSE 'LINKEDIN' END AS "channel",
               a."payload" ->> 'subject' AS "subject", a."payload" ->> 'body' AS "text", a."payload" -> 'copyProvenance' -> 'check' AS "check", a."createdAt" AS "at"
        FROM "ApprovalRequest" a LEFT JOIN "Lead" l ON l."id" = a."payload" ->> 'leadId' AND l."teamId" = a."teamId"
        WHERE a."teamId" = ${teamId} AND a."actionType" = 'MESSAGE_SEND' AND a."createdAt" >= ${since}
        UNION ALL
        SELECT l."id", l."fullName", 'EMAIL', e."subject", e."body", e."copyProvenance" -> 'check', e."createdAt"
        FROM "Email" e JOIN "Campaign" c ON c."id" = e."campaignId" LEFT JOIN "Lead" l ON l."id" = e."leadId"
        WHERE CASE WHEN e."leadId" IS NULL THEN c."teamId" ELSE l."teamId" END = ${teamId}
          AND e."createdAt" >= ${since} AND e."copyProvenance" -> 'check' ->> 'approved' IS DISTINCT FROM 'true'
        UNION ALL
        SELECT l."id", l."fullName", 'LINKEDIN', NULL, m."content", m."copyProvenance" -> 'check', m."createdAt"
        FROM "Message" m JOIN "Lead" l ON l."id" = m."leadId"
        WHERE l."teamId" = ${teamId} AND m."direction" = 'OUTBOUND'
          AND m."createdAt" >= ${since} AND m."copyProvenance" -> 'check' ->> 'approved' IS DISTINCT FROM 'true'
    ), checked AS (
        SELECT *, "check" ->> 'verdict' AS "verdict" FROM messages WHERE jsonb_typeof("check") = 'object'
    )`;

export async function messageCheckReport(teamId: string, now = new Date()): Promise<MessageCheckReport> {
    const checked = checkedMessages(teamId, new Date(now.getTime() - DAYS * 86_400_000));
    const [policy, [counts], reasons, samples] = await Promise.all([
        prisma.organizationPolicy.findUnique({ where: { organizationId: teamId }, select: { checksMessages: true } }),
        prisma.$queryRaw<[Pick<MessageCheckReport, "checked" | "held">]>(Prisma.sql`${checked}
            SELECT COUNT(*)::int AS "checked", COUNT(*) FILTER (WHERE "verdict" <> 'SEND')::int AS "held"
            FROM checked`),
        prisma.$queryRaw<MessageCheckReport["reasons"]>(Prisma.sql`${checked}
            SELECT r."reason", COUNT(*)::int AS "count" FROM checked, jsonb_array_elements_text("check" -> 'reasons') AS r("reason")
            WHERE "verdict" <> 'SEND' GROUP BY 1 ORDER BY 2 DESC, 1`),
        prisma.$queryRaw<(Omit<MessageCheckReport["samples"][number], "at"> & { at: Date })[]>(Prisma.sql`${checked}
            SELECT "leadId", "name", "channel", "subject", "text", "check" -> 'reasons' AS "reasons", "at"
            FROM checked WHERE "verdict" = 'HOLD' AND "text" <> '' ORDER BY "at" DESC LIMIT ${SAMPLES}`),
    ]);

    return {
        checksOn: policy?.checksMessages ?? false,
        ready: Boolean(process.env["JEV_API_KEY"]),
        ...counts,
        reasons,
        samples: samples.map((sample) => ({ ...sample, text: toPlainText(sample.text).replace(/\s+/g, " ").slice(0, SAMPLE_CHARS), at: sample.at.toISOString() })),
    };
}
