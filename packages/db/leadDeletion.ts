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
 * Deletes a team's leads. Every foreign key to Lead is ON DELETE RESTRICT, so each table is dealt with here:
 * sent emails and consent records stay without the lead, everything else is erased.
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

        const { count } = await tx.lead.deleteMany({ where: { id: { in: leadIds }, teamId } });
        return { count, blocked: [] };
    }, { timeout: 30_000 });
}
