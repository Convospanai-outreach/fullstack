// Fills in the missing email on imported leads (NetJana or CSV), through Hunter.
// A credit is held for each lookup and given back unless an email is saved on the lead.
import { prisma } from "@/lib/db";
import { APIError } from "@/lib/apiResponse";
import { deductCredits, refundCredits } from "@/lib/credits";
import { recordLeadDataSources } from "@/lib/crm/leadDataSource";
import { linkedInHandle } from "@/lib/crm/linkedin";
import { HunterService } from "@/modules/hunter-email-finder/service/hunterService";
import { hunterApiKey } from "@/modules/hunter-email-finder/service/hunterApiKey";

export const EMAIL_LOOKUPS_PER_RUN = 10; // keeps one click within the web proxy's time limit

type Data = Record<string, unknown>;
const lookedUp = (enrichedData: unknown) => Boolean((enrichedData as Data | null)?.["emailLookedUpAt"]);

/** Imported leads with no email that Hunter has not been asked about yet. */
export async function leadsAwaitingEmail(teamId: string) {
    const leads = await prisma.lead.findMany({
        where: { teamId, source: { in: ["netjana", "csv_import"] }, email: null },
        select: { id: true, fullName: true, company: true, domain: true, linkedIn: true, enrichedData: true },
        orderBy: { createdAt: "asc" },
        take: 500,
    });
    // Hunter needs a LinkedIn handle, or a name with a company to look in.
    return leads.filter((l) => !lookedUp(l.enrichedData) && (linkedInHandle(l.linkedIn) || (l.fullName && (l.domain || l.company))));
}

export async function findMissingEmails(teamId: string) {
    // Without a key Hunter's client answers "nothing found", which would mark every lead as tried.
    if (!hunterApiKey()) throw new APIError("Email finding is not set up.", 503, "HUNTER_NOT_CONFIGURED");

    const waiting = await leadsAwaitingEmail(teamId);
    const result = { found: 0, notFound: 0, alreadyHeld: 0, doNotContact: 0, failed: 0, outOfCredits: false, creditsUsed: 0, remaining: 0 };
    let handled = 0;

    for (const lead of waiting.slice(0, EMAIL_LOOKUPS_PER_RUN)) {
        if (!(await deductCredits(teamId, 1, "Email lookup", { leadId: lead.id }))) {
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
                const same = { equals: email, mode: "insensitive" as const };
                if (await prisma.suppressionEntry.findFirst({ where: { teamId, email: same }, select: { id: true } })) outcome = "doNotContact";
                else if (await prisma.lead.findFirst({ where: { teamId, email: same }, select: { id: true } })) outcome = "alreadyHeld";
                else outcome = "found";
            }
            const enrichedData = { ...((lead.enrichedData ?? {}) as Data), emailLookedUpAt: new Date().toISOString() };
            await prisma.lead.update({
                where: { id: lead.id },
                data: { enrichedData, ...(outcome === "found" ? { email } : {}) },
            });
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
        } finally {
            if (!kept) await refundCredits(teamId, 1, "Email lookup: nothing saved", { leadId: lead.id });
        }
    }
    result.remaining = waiting.length - handled;
    return result;
}
