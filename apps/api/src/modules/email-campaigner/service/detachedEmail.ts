import type { TransactionClient } from "@/lib/db";
import { readOptOut } from "@/lib/optOutReader";

/**
 * A bounce or reply about an email whose lead was deleted. It still counts against the mailbox, and an
 * address that bounced for good or asked to stop still goes on the suppression list.
 */
export async function recordDetachedFeedback(
    tx: TransactionClient,
    input: {
        teamId: string;
        emailId: string;
        trackingId?: string | null;
        kind: "bounce" | "reply";
        source: string;
        from?: string;
        subject?: string;
        body?: string;
        headers?: Record<string, string>;
    },
) {
    await tx.email.update({
        where: { id: input.emailId },
        data: input.kind === "bounce" ? { bouncedAt: new Date(), status: "bounced" } : { repliedAt: new Date(), status: "replied" },
    });
    if (input.kind === "reply" && readOptOut({ subject: input.subject ?? "", body: input.body ?? "", headers: input.headers })?.class !== "OPT_OUT") return;

    // deleteLeads() kept the address the mail went to under the unsubscribe token.
    const token = await tx.emailEvent.findFirst({
        where: {
            teamId: input.teamId,
            provider: "UNSUBSCRIBE_LINK",
            type: "UNSUBSCRIBE_TOKEN",
            providerMessageId: { in: [input.emailId, ...(input.trackingId ? [input.trackingId] : [])] },
        },
        select: { payload: true },
    });
    const recipient = (token?.payload as { recipient?: unknown } | null)?.recipient;
    const addresses = new Set(
        [recipient, input.kind === "reply" ? input.from : null]
            .filter((value): value is string => typeof value === "string" && value.includes("@"))
            .map((value) => value.trim().toLowerCase()),
    );
    for (const email of addresses) {
        await tx.suppressionEntry.upsert({
            where: { teamId_email: { teamId: input.teamId, email } },
            create: { teamId: input.teamId, email, reason: input.kind === "bounce" ? "BOUNCE" : "OPT_OUT", source: input.source },
            // Keep the first reason: an unsubscribe must never be relabelled as a bounce.
            update: {},
        });
        // A bounce entry only means the address was dead. This person has now said no, so record that.
        if (input.kind === "reply") {
            await tx.suppressionEntry.updateMany({
                where: { teamId: input.teamId, email, reason: "BOUNCE" },
                data: { reason: "OPT_OUT", source: input.source },
            });
        }
    }
}
