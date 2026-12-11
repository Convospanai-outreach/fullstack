// Fills in the missing email on imported leads (NetJana or CSV), through Hunter.
// A credit is held for each lookup and given back unless an email is saved on the lead.
import { prisma } from "@/lib/db";
import { APIError } from "@/lib/apiResponse";
import { deductCredits, refundCredits } from "@/lib/credits";
import { recordLeadDataSources } from "@/lib/crm/leadDataSource";
import { sameEmail } from "@/lib/crm/emailMatch";
import { linkedInHandle } from "@/lib/crm/linkedin";
import { HunterService } from "@/modules/hunter-email-finder/service/hunterService";
import { hunterApiKey } from "@/modules/hunter-email-finder/service/hunterApiKey";

export const EMAIL_LOOKUPS_PER_RUN = 10;
const LOOKUP_WINDOW_MS = 60_000; // no new lookup after this, so the answer beats the web proxy's time limit

type Data = Record<string, unknown>;
const lookedUp = (enrichedData: unknown) => Boolean((enrichedData as Data | null)?.["emailLookedUpAt"]);

/** Imported leads with no email that Hunter has not been asked about yet. */
export async function leadsAwaitingEmail(teamId: string) {
    const page = (after?: string) => prisma.lead.findMany({
        where: { teamId, source: { in: ["netjana", "csv_import"] }, email: null },
        select: { id: true, fullName: true, company: true, domain: true, linkedIn: true, enrichedData: true, updatedAt: true },
        orderBy: [{ createdAt: "asc" }, { id: "asc" }],
        take: 500,
        ...(after ? { cursor: { id: after }, skip: 1 } : {}),
    });
    const waiting: Awaited<ReturnType<typeof page>> = [];
    // Leads already tried stay in this query, so read every page rather than only the oldest.
    for (let leads = await page(); ; leads = await page(leads[leads.length - 1]!.id)) {
        // Hunter needs a LinkedIn handle, or a name with a company to look in.
        waiting.push(...leads.filter((l) => !lookedUp(l.enrichedData) && (linkedInHandle(l.linkedIn) || (l.fullName && (l.domain || l.company)))));
        if (leads.length < 500) return waiting;
    }
}

export async function findMissingEmails(teamId: string) {
    // Without a key Hunter's client answers "nothing found", which would mark every lead as tried.
    if (!hunterApiKey()) throw new APIError("Email finding is not set up.", 503, "HUNTER_NOT_CONFIGURED");

    const waiting = await leadsAwaitingEmail(teamId);
    const result = { found: 0, notFound: 0, alreadyHeld: 0, doNotContact: 0, failed: 0, outOfCredits: false, creditsUsed: 0, remaining: 0 };
    let handled = 0;
    const stopAt = Date.now() + LOOKUP_WINDOW_MS;

    for (const lead of waiting.slice(0, EMAIL_LOOKUPS_PER_RUN)) {
        if (Date.now() > stopAt) break;
        const before = (lead.enrichedData ?? {}) as Data;
        // Claim before paying: a second run must not charge for the same lead.
        const claim = await prisma.lead.updateMany({
            where: { id: lead.id, teamId, email: null, updatedAt: lead.updatedAt },
            data: { enrichedData: { ...before, emailLookedUpAt: new Date().toISOString() } },
        });
        if (!claim.count) { handled++; continue; }
        const release = () => prisma.lead.updateMany({ where: { id: lead.id, teamId }, data: { enrichedData: before as object } });

        let paid: unknown;
        try {
            paid = await deductCredits(teamId, 1, "Email lookup", { leadId: lead.id });
        } catch (error) {
            console.error("[NetJana] could not charge for a lookup:", error instanceof Error ? error.message : error);
            result.failed++;
            await release().catch(() => console.error(`[NetJana] could not release lead ${lead.id} for another try`));
            break;
        }
        if (!paid) {
            await release();
            result.outOfCredits = true;
            break;
        }
        let kept = false;
        try {
            const handle = linkedInHandle(lead.linkedIn);
            const hit = await HunterService.find({
                fullName: lead.fullName ?? undefined,
                ...(handle ? { linkedinHandle: handle } : {}),
                ...(lead.domain ? { domain: lead.domain } : { company: lead.company ?? undefined }),
            });
            const email = hit.email?.trim().toLowerCase();
            let outcome: "found" | "notFound" | "alreadyHeld" | "doNotContact" = "notFound";
            if (email) {
                const same = sameEmail(email);
                if (await prisma.suppressionEntry.findFirst({ where: { teamId, email: same }, select: { id: true } })) outcome = "doNotContact";
                else if (await prisma.lead.findFirst({ where: { teamId, email: same }, select: { id: true } })) outcome = "alreadyHeld";
                // Only fill an empty address: a teammate may have added one while Hunter was answering.
                else outcome = (await prisma.lead.updateMany({ where: { id: lead.id, teamId, email: null }, data: { email } })).count ? "found" : "alreadyHeld";
            }
            if (outcome === "found") {
                kept = true;
                result.creditsUsed++;
                await recordLeadDataSources([{ leadId: lead.id, field: "email", source: "HUNTER", value: email! }]);
            }
            result[outcome]++;
            handled++;
        } catch (error) {
            console.error("[NetJana] email lookup failed:", error instanceof Error ? error.message : error);
            result.failed++;
            await release().catch(() => console.error(`[NetJana] could not release lead ${lead.id} for another try`));
        } finally {
            if (!kept) {
                await refundCredits(teamId, 1, "Email lookup: nothing saved", { leadId: lead.id })
                    .catch(() => console.error(`[NetJana] refund of 1 credit failed: team ${teamId}, lead ${lead.id}`));
            }
        }
    }
    result.remaining = waiting.length - handled;
    return result;
}
