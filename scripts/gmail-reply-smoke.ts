// Read-only check of one live reply test (Gmail, Resend or SMTP/IMAP) (docs/runbooks/GMAIL_REPLY_LIVE_TEST.md): prints each hop as
// PASS, FAIL or MISSING from the database. It sends nothing and changes nothing (READ ONLY transaction).
//
// Run: DATABASE_URL=... npx tsx scripts/gmail-reply-smoke.ts --lead <leadId> --since <ISO> [--until <ISO>] --expect normal|ooo|optout|stripped
//
// It prints ids and statuses only, never addresses or message text.
import { PrismaClient } from "@prisma/client";

export type Expect = "normal" | "ooo" | "optout" | "stripped";
export type Hop = { hop: string; result: "PASS" | "FAIL" | "MISSING"; detail: string };

export type Provider = "GMAIL_API" | "RESEND" | "SMTP";

export type Facts = {
    provider: Provider;
    // Resend has no inbox to poll: replies arrive only with a receiving domain and a webhook secret.
    resendCapture: boolean;
    imapSyncedAt: Date | null;
    email: { id: string; providerId: string | null; threadId: string | null; subject: string; createdAt: Date } | null;
    event: { id: string; emailId: string | null; processedAt: Date | null } | null;
    message: { id: string; content: string; createdAt: Date } | null;
    cursor: { lastSyncedAt: Date | null; consecutiveFailures: number; lastError: string | null } | null;
    enrollments: Array<{ status: string; exitReason: string | null }>;
    sentAfterReply: number;
    classification: { aiClassification: string; aiConfidence: number } | null;
    classificationJob: { status: string } | null;
    leadStatus: string;
    suppressed: boolean;
};

const sendIsRecorded = (provider: Provider, email: NonNullable<Facts["email"]>) =>
    provider === "RESEND" ? Boolean(email.providerId)
        : /^<.+@.+>$/.test(email.providerId ?? "") && (provider === "SMTP" || Boolean(email.threadId));

const hop = (name: string, result: Hop["result"], detail: string): Hop => ({ hop: name, result, detail });

export function evaluateHops(f: Facts, expect: Expect): Hop[] {
    const { email, event, message, cursor } = f;
    const hops: Hop[] = [];

    hops.push(!email ? hop("Send recorded with Message-ID", "MISSING", "no send for this lead in the window")
        : hop("Send recorded with Message-ID", sendIsRecorded(f.provider, email) ? "PASS" : "FAIL",
            `${f.provider} email ${email.id}: provider id ${email.providerId ? "stored" : "not stored"}, thread ${email.threadId ? "stored" : "not stored"}`));

    if (f.provider === "RESEND") {
        hops.push(hop("Reply capture configured", f.resendCapture ? "PASS" : "FAIL",
            f.resendCapture ? "receiving domain and webhook secret saved" : "no receiving domain or webhook secret: replies are never seen"));
    } else if (f.provider === "SMTP") {
        hops.push(hop("Inbox sync ran", f.imapSyncedAt && email && f.imapSyncedAt > email.createdAt ? "PASS" : "MISSING",
            "the time is saved even when a sync fails: check the worker log for [ImapReplySync]"));
    } else {
        hops.push(!cursor?.lastSyncedAt ? hop("History sync ran", cursor?.lastError ? "FAIL" : "MISSING", cursor?.lastError ?? "no sync recorded for the mailbox")
            : hop("History sync ran", cursor.consecutiveFailures === 0 && email && cursor.lastSyncedAt > email.createdAt ? "PASS" : "FAIL",
                `last success ${cursor.lastSyncedAt.toISOString()}, failures since: ${cursor.consecutiveFailures}`));
    }

    hops.push(message ? hop("Reply stored", "PASS", `message ${message.id}`) : hop("Reply stored", "MISSING", "no inbound email message in the window"));

    hops.push(!event ? hop("REPLY_RECEIVED event stored", "MISSING", `no ${f.provider} event`)
        // Gmail and IMAP set processedAt when done. The Resend webhook writes the event and message in one transaction and never sets it.
        : hop("REPLY_RECEIVED event stored", event.processedAt || f.provider === "RESEND" ? "PASS" : "FAIL", `event ${event.id}`));

    hops.push(!event ? hop("Matched to the sent email", "MISSING", "no event")
        : hop("Matched to the sent email", email && event.emailId === email.id ? "PASS" : "FAIL",
            f.provider === "RESEND" ? "matched by the reply+<trackingId> address" : "check In-Reply-To / References by hand: the database does not store the inbound headers"));

    hops.push(!message ? hop("Reply body stored", "MISSING", "no message")
        : hop("Reply body stored", message.content.trim() && message.content !== email?.subject && message.content !== "Reply detected" && !/^re:[^\n]*$/i.test(message.content.trim()) ? "PASS" : "FAIL",
            "FAIL means only the subject was stored, so an opt-out in the body cannot be read"));

    const live = f.enrollments.filter((e) => ["ACTIVE", "SCHEDULING", "SCHEDULED", "MANUAL_REVIEW"].includes(e.status));
    hops.push(f.sentAfterReply > 0 ? hop("Sequence stops", "FAIL", `${f.sentAfterReply} sequence step(s) sent after the reply`)
        : !f.enrollments.length ? hop("Sequence stops", "MISSING", "lead is not in a sequence")
        : live.length ? hop("Sequence stops", "MISSING", "still enrolled: it exits when the next step comes due, so run again after that time")
        : hop("Sequence stops", "PASS", f.enrollments.map((e) => `${e.status} ${e.exitReason ?? ""}`.trim()).join(", ")));

    const c = f.classification;
    const wanted = expect === "optout" ? c?.aiClassification === "DNC" : expect === "ooo" ? c?.aiClassification === "OOO" : !["DNC", "OOO"].includes(c?.aiClassification ?? "");
    hops.push(!c ? hop("Reply classified", f.classificationJob?.status === "failed" ? "FAIL" : "MISSING", `job: ${f.classificationJob?.status ?? "none"}`)
        : hop("Reply classified", wanted && c.aiClassification !== "UNSURE" ? "PASS" : "FAIL", `${c.aiClassification} at ${c.aiConfidence}`));

    const optedOut = f.leadStatus === "DNC" || f.suppressed;
    const detail = `lead status ${f.leadStatus}, suppression entry: ${f.suppressed ? "yes" : "no"}`;
    hops.push(expect === "optout"
        ? hop("Opt-out sets DNC", f.leadStatus === "DNC" && f.suppressed ? "PASS" : c ? "FAIL" : "MISSING", detail)
        : hop("Lead not opted out", optedOut ? "FAIL" : message ? "PASS" : "MISSING", detail));

    return hops;
}

async function readFacts(prisma: PrismaClient, leadId: string, since: Date, until: Date): Promise<Facts> {
    return prisma.$transaction(async (tx) => {
        await tx.$executeRawUnsafe("SET TRANSACTION READ ONLY");
        const window = { gte: since, lte: until };
        const lead = await tx.lead.findUnique({ where: { id: leadId }, select: { teamId: true, status: true, email: true } });
        if (!lead?.teamId) throw new Error("Lead not found.");
        const email = await tx.email.findFirst({
            where: { leadId, deliveryProvider: { in: ["GMAIL_API", "RESEND", "SMTP"] }, createdAt: window },
            orderBy: { createdAt: "desc" },
            select: { id: true, providerId: true, threadId: true, subject: true, createdAt: true, mailboxId: true, deliveryProvider: true },
        });
        const provider = (email?.deliveryProvider ?? "GMAIL_API") as Provider;
        const mailbox = email?.mailboxId ? await tx.connectedMailbox.findUnique({
            where: { id: email.mailboxId }, select: { lastSyncAt: true, metadata: true, encryptedRefreshToken: true },
        }) : null;
        const resendCapture = Boolean((mailbox?.metadata as { inboundDomain?: string } | null)?.inboundDomain && mailbox?.encryptedRefreshToken);
        const message = await tx.message.findFirst({
            where: { leadId, direction: "INBOUND", platform: "EMAIL", createdAt: window },
            orderBy: { createdAt: "desc" },
            select: { id: true, content: true, createdAt: true, emailEventId: true },
        });
        const event = await tx.emailEvent.findFirst({
            where: { leadId, type: "REPLY_RECEIVED", provider, ...(message?.emailEventId ? { id: message.emailEventId } : { createdAt: window }) },
            orderBy: { createdAt: "desc" },
            select: { id: true, emailId: true, processedAt: true },
        });
        const cursor = email?.mailboxId ? await tx.mailboxSyncCursor.findUnique({
            where: { mailboxId_cursorType: { mailboxId: email.mailboxId, cursorType: "GMAIL_HISTORY" } },
            select: { lastSyncedAt: true, consecutiveFailures: true, lastError: true },
        }) : null;
        const enrollments = await tx.sequenceEnrollment.findMany({ where: { leadId }, select: { status: true, exitReason: true } });
        const sentAfterReply = message ? await tx.sequenceStepRun.count({ where: { leadId, status: "SENT", completedAt: { gt: message.createdAt } } }) : 0;
        const classification = message ? await tx.replyTracker.findFirst({ where: { leadId, emailId: message.id }, select: { aiClassification: true, aiConfidence: true } }) : null;
        const classificationJob = message ? await tx.job.findUnique({ where: { idempotencyKey: `reply_classification_${message.id}` }, select: { status: true } }) : null;
        const suppressed = lead.email ? Boolean(await tx.suppressionEntry.findUnique({
            where: { teamId_email: { teamId: lead.teamId, email: lead.email.toLowerCase() } }, select: { id: true },
        })) : false;
        return { provider, resendCapture, imapSyncedAt: mailbox?.lastSyncAt ?? null, email, event, message, cursor, enrollments, sentAfterReply, classification, classificationJob, leadStatus: lead.status, suppressed };
    }, { timeout: 30_000 });
}

async function main() {
    const args = process.argv.slice(2);
    const arg = (name: string) => { const i = args.indexOf(`--${name}`); return i >= 0 ? args[i + 1] : undefined; };
    const leadId = arg("lead");
    const since = new Date(arg("since") ?? "");
    const until = arg("until") ? new Date(arg("until")!) : new Date();
    const expect = arg("expect") as Expect;
    if (!leadId || Number.isNaN(since.getTime()) || Number.isNaN(until.getTime()) || !["normal", "ooo", "optout", "stripped"].includes(expect)) {
        throw new Error("Usage: --lead <leadId> --since <ISO> [--until <ISO>] --expect normal|ooo|optout|stripped");
    }
    if (!process.env["DATABASE_URL"]) throw new Error("Set DATABASE_URL to the staging database.");
    const prisma = new PrismaClient();
    try {
        const hops = evaluateHops(await readFacts(prisma, leadId, since, until), expect);
        for (const h of hops) console.log(`${h.result.padEnd(8)}${h.hop} - ${h.detail}`);
        if (hops.some((h) => h.result !== "PASS")) process.exitCode = 1;
    } finally {
        await prisma.$disconnect();
    }
}

if (process.argv[1]?.endsWith("gmail-reply-smoke.ts")) {
    main().catch((error) => {
        console.error(error instanceof Error ? error.message : error);
        process.exit(1);
    });
}
