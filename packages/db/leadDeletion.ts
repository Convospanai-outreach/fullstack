import { createHash } from "node:crypto";
import type { Prisma } from "@prisma/client";

// Emails with these statuses reached (or tried to reach) a mail server. They stay for send statistics.
const ATTEMPTED = ["sent", "delivered", "opened", "clicked", "replied", "bounced", "complained", "unsubscribed", "failed"];

/**
 * What a kept consent record is looked up by once its lead is gone: a SHA-256 of the email or phone.
 * The same address or number must give the same hash however it was typed. Null when there is no value.
 * The workspace is part of the hash, so one person's records cannot be matched across workspaces.
 */
export function hashContact(teamId: string, kind: "email" | "phone", value: string | null | undefined): string | null {
    // A phone keeps its digits only. A missing country code is not guessed.
    const normalised = kind === "email" ? value?.trim().toLowerCase() : value?.replace(/\D/g, "");
    return normalised ? createHash("sha256").update(`${teamId}\n${normalised}`).digest("hex") : null;
}

/**
 * Records a send that finished after its lead was deleted, the way the delete leaves an older one: no lead
 * and no content, and the unsubscribe link in the delivered mail still works.
 */
export async function recordSendAfterDelete(
    db: { $transaction: (...args: any[]) => Promise<any> },
    teamId: string,
    recipient: string,
    email: Omit<Prisma.EmailUncheckedCreateInput, "leadId" | "subject" | "body">,
) {
    return db.$transaction(async (tx: Prisma.TransactionClient) => {
        const kept = await tx.email.create({ data: { ...email, leadId: null, subject: "", body: "" } });
        await tx.emailEvent.createMany({
            data: [{ teamId, type: "UNSUBSCRIBE_TOKEN", provider: "UNSUBSCRIBE_LINK", providerMessageId: email.trackingId ?? kept.id, payload: { recipient: recipient.trim().toLowerCase() } }],
            skipDuplicates: true,
        });
        return kept;
    });
}

/**
 * A landing-page submission has no link to the lead; it is matched by email, the way intake matches it. The row
 * stays for funnel counts, holding only the visitor's consent answer under a hash of the address. Phone-only
 * submissions are not matched.
 */
async function eraseLandingSubmissions(tx: Prisma.TransactionClient, teamId: string, leadIds: string[], emails: string[]) {
    if (emails.length === 0) return;
    // An address another lead still holds is still a contact (removing a duplicate must not touch it).
    const rows = await tx.$queryRaw<Array<{ id: string; email: string; sessionId: string | null; rawPayload: unknown }>>`
        SELECT ll."id", lower(trim(ll."email")) AS "email", ll."sessionId", ll."rawPayload" FROM "LandingLead" ll
        WHERE ll."teamId" = ${teamId} AND lower(trim(ll."email")) = ANY(${emails})
            AND NOT EXISTS (SELECT 1 FROM "Lead" l WHERE l."teamId" = ll."teamId"
                AND lower(trim(l."email")) = lower(trim(ll."email")) AND l."id" <> ALL(${leadIds}))`;
    if (rows.length === 0) return;

    const ids = rows.map((row) => row.id);
    for (const row of rows) {
        const consent = (row.rawPayload as { consent?: Prisma.InputJsonValue } | null)?.consent;
        await tx.landingLead.update({
            where: { id: row.id },
            data: {
                name: null, email: null, phone: null, company: null, title: null, ipAddress: null, userAgent: null,
                socialToken: null, referrer: null, whatsappConsent: null,
                rawPayload: consent ? { consent, emailHash: hashContact(teamId, "email", row.email) } : {},
            },
        });
    }
    await tx.blindIndex.deleteMany({ where: { teamId, entityType: "LandingLead", entityId: { in: ids } } });
    // The queued or finished intake event carries its own copy of the name and address.
    await tx.$executeRaw`UPDATE "OutboxEvent" SET "payload" = "payload" - 'email' - 'name'
        WHERE "teamId" = ${teamId} AND "aggregateType" = 'LandingLead' AND "aggregateId" = ANY(${ids})
            AND jsonb_typeof("payload") = 'object'`;
    // The Meta conversion event carries the visitor's cookies and page address.
    await tx.outboxEvent.deleteMany({ where: { teamId, eventType: "LANDING_META_LEAD_CAPI", aggregateId: { in: ids } } });
    await tx.$executeRaw`DELETE FROM "Job" WHERE "teamId" = ${teamId} AND "type" = 'meta_capi_lead'
        AND "status" IN ('queued', 'pending') AND "payload" ->> 'landingLeadId' = ANY(${ids})`;
    await tx.$executeRaw`UPDATE "Job" SET "payload" = "payload" - 'fbc' - 'fbp' - 'eventSourceUrl'
        WHERE "teamId" = ${teamId} AND "type" = 'meta_capi_lead' AND "payload" ->> 'landingLeadId' = ANY(${ids})`;
    // A session another submission still stands on is left alone. The fixed "anchor" click stays for the funnel report.
    const sessions = rows.flatMap((row) => (row.sessionId ? [row.sessionId] : []));
    if (sessions.length > 0) {
        await tx.$executeRaw`UPDATE "LandingEvent" e SET "ipAddress" = NULL, "userAgent" = NULL,
                "eventData" = CASE WHEN e."eventData" ->> 'cta' = 'anchor' THEN '{"cta":"anchor"}'::jsonb END
            WHERE e."teamId" = ${teamId} AND e."sessionId" = ANY(${sessions})
                AND NOT EXISTS (SELECT 1 FROM "LandingLead" o WHERE o."teamId" = e."teamId" AND o."sessionId" = e."sessionId"
                    AND o."id" <> ALL(${ids}) AND (o."email" IS NOT NULL OR o."phone" IS NOT NULL))`;
    }
}

/**
 * Deletes a team's leads. Each table holding a lead's data is dealt with here: sent emails, consent records
 * and landing submissions stay without the person, everything else is erased or blanked.
 *
 * An opted-out lead's address goes on the suppression list first. One with no email cannot be suppressed,
 * so nothing is deleted and its id comes back in `blocked`.
 */
export async function deleteLeadsWithRecords(
    db: { $transaction: (...args: any[]) => Promise<any> },
    teamId: string,
    ids: string[],
    isDoNotContact: (status: string) => boolean,
): Promise<{ count: number; blocked: string[] }> {
    return db.$transaction(async (tx: Prisma.TransactionClient) => {
        // Locked first, so a row written for one of these leads mid-delete cannot slip in between.
        await tx.$queryRaw`SELECT "id" FROM "Lead" WHERE "id" = ANY(${ids}) AND "teamId" = ${teamId} FOR UPDATE`;
        const leads = await tx.lead.findMany({
            where: { id: { in: ids }, teamId },
            select: { id: true, email: true, phone: true, whatsappNumber: true, status: true },
        });
        const blocked = leads.filter((l) => isDoNotContact(l.status) && !l.email?.trim()).map((l) => l.id);
        if (blocked.length > 0 || leads.length === 0) return { count: 0, blocked };

        const leadIds = leads.map((l) => l.id);
        const byLead = { leadId: { in: leadIds } };
        const addresses = new Map(leads.map((l) => [l.id, l.email?.trim().toLowerCase()]));

        const optedOut = leads.filter((l) => isDoNotContact(l.status));
        if (optedOut.length > 0) {
            await tx.suppressionEntry.createMany({
                data: optedOut.map((l) => ({ teamId, email: addresses.get(l.id)!, reason: "OPT_OUT", source: "LEAD_DELETE" })),
                skipDuplicates: true,
            });
            // A bounce entry only means the address was dead. This person said no, so record that.
            await tx.suppressionEntry.updateMany({
                where: { teamId, email: { in: optedOut.map((l) => addresses.get(l.id)!) }, reason: "BOUNCE" },
                data: { reason: "OPT_OUT", source: "LEAD_DELETE" },
            });
        }

        const attempted = await tx.email.findMany({
            where: { ...byLead, OR: [{ status: { in: ATTEMPTED } }, { events: { some: { type: "SENT" } } }] },
            select: { id: true, leadId: true, trackingId: true },
        });
        if (attempted.length > 0) {
            // An unsubscribe link in mail already sent must still work, so keep its token and recipient
            // the same way registerStandaloneUnsubscribe() does.
            const tokens = attempted.flatMap((email) => {
                const recipient = addresses.get(email.leadId!);
                return recipient
                    ? [{ teamId, type: "UNSUBSCRIBE_TOKEN", provider: "UNSUBSCRIBE_LINK", providerMessageId: email.trackingId ?? email.id, payload: { recipient } }]
                    : [];
            });
            await tx.emailEvent.createMany({ data: tokens, skipDuplicates: true });
            await tx.email.updateMany({
                where: { id: { in: attempted.map((email) => email.id) } },
                data: { leadId: null, subject: "", body: "" },
            });
        }
        // Events carry their own copies: the subject on a send, the address on provider feedback. The
        // unsubscribe token keeps its address, so the link in mail already sent still works.
        await tx.$executeRaw`UPDATE "EmailEvent"
            SET "payload" = CASE WHEN "payload" -> 'subject' IS NULL THEN "payload" - 'recipient'
                ELSE jsonb_set("payload" - 'recipient', '{subject}', '""'::jsonb) END
            WHERE ("emailId" = ANY(${attempted.map((email) => email.id)}) OR "leadId" = ANY(${leadIds}))
                AND "type" <> 'UNSUBSCRIBE_TOKEN' AND jsonb_typeof("payload") = 'object'`;
        await tx.email.deleteMany({ where: byLead }); // what is left was never sent

        const withConsent = new Set((await tx.consentLedger.findMany({ where: byLead, select: { leadId: true } })).map((row) => row.leadId));
        for (const lead of leads.filter((l) => withConsent.has(l.id))) {
            const kept = { leadId: null, teamId, emailHash: hashContact(teamId, "email", lead.email), ipAddress: null, notes: null };
            // Each row is filed under the number its channel used. WhatsApp first; the second call takes the rest.
            await tx.consentLedger.updateMany({
                where: { leadId: lead.id, channel: "WHATSAPP" },
                data: { ...kept, phoneHash: hashContact(teamId, "phone", lead.whatsappNumber || lead.phone) },
            });
            await tx.consentLedger.updateMany({
                where: { leadId: lead.id },
                data: { ...kept, phoneHash: hashContact(teamId, "phone", lead.phone || lead.whatsappNumber) },
            });
        }

        await tx.conversationEntry.deleteMany({ where: byLead });
        await tx.conversationThread.deleteMany({ where: byLead });
        await tx.generation.deleteMany({ where: byLead });
        await tx.whatsAppMessage.deleteMany({ where: byLead });
        await tx.meetingCoordinationQueue.deleteMany({ where: byLead });
        await tx.replyTracker.deleteMany({ where: byLead });
        await tx.leadDataSource.deleteMany({ where: byLead });

        // No foreign key, or one that only clears the link: these would keep the person's text otherwise.
        await tx.aiDraftBatchItem.deleteMany({ where: byLead });
        await tx.verificationLog.deleteMany({ where: byLead });
        await tx.overseerNudge.deleteMany({ where: byLead });
        await tx.task.deleteMany({ where: byLead });
        await tx.dmFlowRun.deleteMany({ where: byLead }); // keyed by the person's social id
        // Held or queued messages for the lead. Message approvals are filed under "leadId:CHANNEL",
        // draft approvals under the email's id with the lead in the payload.
        await tx.$executeRaw`DELETE FROM "ApprovalRequest" WHERE "teamId" = ${teamId}
            AND (("entityType" = 'Lead' AND split_part("entityId", ':', 1) = ANY(${leadIds})) OR "payload" ->> 'leadId' = ANY(${leadIds}))`;
        // Kept, blanked: the calendar slot, and the row that stops one comment being answered twice.
        await tx.meeting.updateMany({ where: byLead, data: { title: "Deleted lead", notes: null } });
        // Anything still queued is dropped first, while the rows can still be found by lead.
        await tx.keywordTriggerReply.updateMany({ where: { ...byLead, status: "PENDING" }, data: { status: "SKIPPED" } });
        await tx.keywordTriggerReply.updateMany({ where: { ...byLead, publicStatus: "PENDING" }, data: { publicStatus: "SKIPPED" } });
        await tx.keywordTriggerReply.updateMany({ where: byLead, data: { personKey: "", personHandle: null, commentId: null, messageId: null, lastError: null, leadId: null } });
        await tx.sequenceStepRun.updateMany({ where: byLead, data: { errorMessage: null } });
        // Send jobs: drop the waiting ones, and take the written email out of the rest.
        await tx.$executeRaw`DELETE FROM "Job" WHERE "teamId" = ${teamId} AND "type" = 'email_sending'
            AND "status" IN ('queued', 'pending') AND "payload" ->> 'leadId' = ANY(${leadIds})`;
        await tx.$executeRaw`UPDATE "Job" SET "payload" = "payload" - 'precomputedDraft' - 'savedDraft' - 'enrichmentData' - 'context' - 'subject' - 'body'
            WHERE "teamId" = ${teamId} AND "type" = 'email_sending' AND "payload" ->> 'leadId' = ANY(${leadIds})`;
        await eraseLandingSubmissions(tx, teamId, leadIds, [...addresses.values()].filter((email): email is string => !!email));

        const { count } = await tx.lead.deleteMany({ where: { id: { in: leadIds }, teamId } });
        return { count, blocked: [] };
    }, { timeout: 30_000 });
}
