// Contacts held in NetJana, brought into this team's leads. Both directions end in importNetjanaContacts:
// "find in NetJana" (we ask, with an ICP) and the webhook (NetJana sends a segment).
import { prisma } from "@/lib/db";
import { APIError } from "@/lib/apiResponse";
import { recordLeadDataSources, type LeadDataSourceInput } from "@/lib/crm/leadDataSource";
import { canonicalLinkedInProfileUrl, linkedInForStorage } from "@/lib/crm/linkedin";
import { extractDomainFromEmail, tryNormalizeDomain } from "@/lib/crm/domain";
import { sameEmail } from "@/lib/crm/emailMatch";
import { readIcpProfile } from "@/modules/icp-builder/service/icpCriteria";
import { rescoreIcpLeads, SIGNAL_KEYS, type SignalKey, type StoredWebsiteSignals } from "@/modules/icp-builder/service/icpFit";

export const NETJANA_MAX_IMPORT = 500;

export type NetjanaContact = {
    id?: string;
    full_name?: string | null;
    email?: string | null;
    phone?: string | null;
    linkedin_url?: string | null;
    department?: string | null;
    seniority?: string | null;
    location?: string | null;
    company?: string | null;
    domain?: string | null;
    industry?: string | null;
    group?: string | null;
    review_status?: string | null;
    score?: number | null;
    custom?: Record<string, string> | null;
};

export type NetjanaCriteria = { industry?: string; role?: string; location?: string };

type Rule = { field: string; operator: "contains"; value: string };
type Group = { op: "and" | "or"; rules: Array<Rule | Group> };

// NetJana refuses more than 30 rules in one filter: 5 industries + 6 roles (3 fields each) + 6 places = 29.
const terms = (value: string | undefined, max: number) =>
    String(value ?? "").split(/[,;/|]/).map((t) => t.trim()).filter(Boolean).slice(0, max);

/** The search a saved ICP stands for, whichever of the saved shapes it has. */
export function searchFromIcp(criteria: unknown): Required<NetjanaCriteria> {
    const icp = readIcpProfile(criteria);
    // The buyer and the budget owner are both worth reaching. NetJana takes 6 roles at most.
    const roles = [...new Set([...icp.roles, ...icp.budgetOwners])].slice(0, 6);
    return { industry: icp.industries.join(", "), role: roles.join(", "), location: icp.geographies.join(", ") };
}

/** Any of the values within one criterion, all of the criteria together. */
export function criteriaToFilter(criteria: NetjanaCriteria): Group {
    const any = (rules: Rule[]): Group => ({ op: "or", rules });
    const rule = (field: string, value: string): Rule => ({ field, operator: "contains", value });
    const groups = [
        any(terms(criteria.industry, 5).map((v) => rule("industry", v))),
        any(terms(criteria.role, 6).flatMap((v) => ["custom:job_title", "department", "seniority"].map((f) => rule(f, v)))),
        any(terms(criteria.location, 6).map((v) => rule("location", v))),
    ].filter((g) => g.rules.length > 0);
    return { op: "and", rules: groups };
}

export function netjanaTeamAllowed(teamId: string) {
    return (process.env["NETJANA_DATA_TEAM_IDS"] || "").split(",").map((t) => t.trim()).filter(Boolean).includes(teamId);
}

/** The NetJana key opens one NetJana workspace, so only the teams named here may use it. */
export function netjanaConfigFor(teamId: string) {
    const url = (process.env["NETJANA_URL"] || "").trim().replace(/\/+$/, "");
    const apiKey = (process.env["NETJANA_DATA_API_KEY"] || "").trim();
    return url && apiKey && netjanaTeamAllowed(teamId) ? { url, apiKey } : null;
}

export async function searchNetjana(teamId: string, criteria: NetjanaCriteria) {
    const config = netjanaConfigFor(teamId);
    if (!config) throw new APIError("NetJana is not connected for this workspace.", 403, "NETJANA_NOT_CONNECTED");
    const filter = criteriaToFilter(criteria);
    if (!filter.rules.length) throw new APIError("Give an industry, role or location to search for.", 400, "VALIDATION_ERROR");

    const contacts: NetjanaContact[] = [];
    let total = 0;
    let after = 0;
    // NetJana answers 100 at a time, ordered by id.
    while (contacts.length < NETJANA_MAX_IMPORT) {
        let page: { total: number; rows: NetjanaContact[] };
        try {
            const res = await fetch(`${config.url}/api/v1/data/search`, {
                method: "POST",
                headers: { "Content-Type": "application/json", "x-api-key": config.apiKey },
                body: JSON.stringify({ filter, after }),
                signal: AbortSignal.timeout(10_000),
            });
            if (!res.ok) throw new Error(`HTTP ${res.status}`);
            page = (await res.json()) as typeof page;
        } catch (error) {
            console.error("[NetJana] search failed:", error instanceof Error ? error.message : error);
            throw new APIError("NetJana did not answer. Try again in a minute.", 502, "NETJANA_UNAVAILABLE");
        }
        total = page.total;
        contacts.push(...page.rows);
        if (page.rows.length < 100) break;
        after = Number(page.rows[page.rows.length - 1]!.id);
    }
    return { total, contacts: contacts.slice(0, NETJANA_MAX_IMPORT) };
}

const clean = (value: unknown, max = 200) => (typeof value === "string" ? value.trim().slice(0, max) : "") || undefined;

export function toLeadFields(contact: NetjanaContact) {
    const email = clean(contact.email, 320)?.toLowerCase();
    const rawLinkedIn = clean(contact.linkedin_url, 500);
    const linkedIn = rawLinkedIn && canonicalLinkedInProfileUrl(rawLinkedIn) ? linkedInForStorage(rawLinkedIn) : undefined;
    return {
        fullName: clean(contact.full_name),
        email: email?.includes("@") ? email : undefined,
        phone: clean(contact.phone, 40),
        linkedIn,
        company: clean(contact.company),
        domain: tryNormalizeDomain(clean(contact.domain)) ?? (email ? extractDomainFromEmail(email) : null) ?? undefined,
        jobTitle: clean(contact.custom?.["job_title"]),
        location: clean(contact.location),
    };
}

export async function importNetjanaContacts(teamId: string, contacts: NetjanaContact[], campaignId?: string) {
    if (contacts.length > NETJANA_MAX_IMPORT) {
        throw new APIError(`Send at most ${NETJANA_MAX_IMPORT} contacts at a time.`, 400, "TOO_MANY_CONTACTS");
    }
    if (campaignId && !(await prisma.campaign.findFirst({ where: { id: campaignId, teamId }, select: { id: true } }))) {
        throw new APIError("Campaign not found.", 404, "NOT_FOUND");
    }

    const blocked = await prisma.suppressionEntry.findMany({ where: { teamId }, select: { email: true } });
    const suppressed = new Set(blocked.map((s) => s.email.toLowerCase()));
    const result = { received: contacts.length, created: 0, filled: 0, unchanged: 0, doNotContact: 0, unusable: 0 };
    const touched: string[] = [];

    for (const contact of contacts) {
        const fields = toLeadFields(contact);
        if (!fields.email && !fields.linkedIn) { result.unusable++; continue; }
        if (fields.email && suppressed.has(fields.email)) { result.doNotContact++; continue; }

        const existing =
            (fields.email ? await prisma.lead.findFirst({ where: { teamId, email: sameEmail(fields.email) } }) : null) ??
            (fields.linkedIn ? await prisma.lead.findFirst({ where: { teamId, linkedIn: fields.linkedIn } }) : null);

        const about = {
            contactId: contact.id ?? null,
            group: clean(contact.group) ?? null,
            industry: clean(contact.industry) ?? null,
            department: clean(contact.department) ?? null,
            seniority: clean(contact.seniority) ?? null,
        };
        let leadId: string;
        let written: Record<string, string>;

        if (existing) {
            // Only empty fields are filled: what the team already holds wins.
            written = Object.fromEntries(
                Object.entries(fields).filter(([key, value]) => value && !(existing as Record<string, unknown>)[key]),
            ) as Record<string, string>;
            const joinCampaign = campaignId && !existing.campaignId ? { campaignId } : {};
            if (!Object.keys(written).length && !joinCampaign.campaignId) { result.unchanged++; continue; }
            const enriched = (existing.enrichedData ?? {}) as Record<string, unknown>;
            await prisma.lead.update({
                where: { id: existing.id },
                data: { ...written, ...joinCampaign, enrichedData: { ...enriched, netjanaData: about } },
            });
            leadId = existing.id;
            result.filled++;
        } else {
            written = Object.fromEntries(Object.entries(fields).filter(([, value]) => value)) as Record<string, string>;
            // No consent or lawful basis is recorded: a row in a file is not the person agreeing to be contacted.
            const lead = await prisma.lead.create({
                data: {
                    ...written,
                    teamId,
                    campaignId,
                    source: "netjana",
                    status: "NEW",
                    tags: ["netjana", about.industry, about.group].filter((t): t is string => !!t),
                    enrichedData: { netjanaData: about },
                },
                select: { id: true },
            });
            leadId = lead.id;
            result.created++;
        }

        touched.push(leadId);
        await recordLeadDataSources(
            Object.entries(written).map(([field, value]): LeadDataSourceInput => ({ leadId, field, source: "NETJANA", value })),
        );
    }
    if (campaignId) {
        const targetCount = await prisma.lead.count({ where: { campaignId } });
        const campaign = await prisma.campaign.update({ where: { id: campaignId }, data: { targetCount }, select: { icpId: true } });
        // Leads that joined the campaign are scored against its ICP, as when leads are added in the app.
        if (campaign.icpId && touched.length) await rescoreIcpLeads(teamId, campaign.icpId, touched);
    }
    return result;
}

// --- Website signals ------------------------------------------------------------------------
// What NetJana read from a company's own website (no online booking, hiring, funding, tech stack...).
// The ICP fit uses them for the business challenge, buying trigger and tech maturity parts.

type NetjanaSignal = { signal_key: string; value?: { present?: unknown; number?: unknown } | null; evidence_url?: string | null; observed_at?: string };
type NetjanaSignalsAnswer = {
    companies?: Array<{ domain?: string; signals?: NetjanaSignal[] }>;
    /** Companies NetJana tried to read this time and could not. */
    failed?: Array<{ domain?: string; reason?: string }>;
    /** Companies not read this time: past NetJana's per-request batch or its plan's company limit. */
    skipped?: number;
};

export const SIGNAL_DOMAINS_PER_CALL = 200;

/** NetJana's answer as what a lead stores. Companies NetJana has not checked are left out. */
export function toStoredSignals(answer: NetjanaSignalsAnswer): Map<string, StoredWebsiteSignals> {
    const out = new Map<string, StoredWebsiteSignals>();
    for (const company of answer.companies ?? []) {
        const domain = typeof company.domain === "string" ? company.domain.toLowerCase() : "";
        if (!domain || !Array.isArray(company.signals) || !company.signals.length) continue;
        const values: StoredWebsiteSignals["values"] = {};
        let checkedAt = "";
        for (const signal of company.signals) {
            if (!(SIGNAL_KEYS as readonly string[]).includes(signal.signal_key) || typeof signal.value?.present !== "boolean") continue;
            values[signal.signal_key as SignalKey] = {
                present: signal.value.present,
                ...(typeof signal.value.number === "number" ? { number: signal.value.number } : {}),
                evidenceUrl: typeof signal.evidence_url === "string" ? signal.evidence_url : null,
            };
            if (typeof signal.observed_at === "string" && signal.observed_at > checkedAt) checkedAt = signal.observed_at;
        }
        if (Object.keys(values).length) out.set(domain, { domain, checkedAt, values });
    }
    return out;
}

async function askNetjanaForSignals(config: { url: string; apiKey: string }, domains: string[], targetRoles: string[]): Promise<NetjanaSignalsAnswer> {
    const res = await fetch(`${config.url}/api/v1/data/signals`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-api-key": config.apiKey },
        // collect: NetJana reads the sites it has not checked yet, within its plan's company limit.
        // target_roles: the "hiring for your target roles" signal looks for these job titles.
        body: JSON.stringify({ domains, collect: true, ...(targetRoles.length ? { target_roles: targetRoles } : {}) }),
        signal: AbortSignal.timeout(60_000),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return (await res.json()) as NetjanaSignalsAnswer;
}

/** The campaign ICP's buyer and budget-owner titles (NetJana takes 10 at most). */
async function targetRolesFor(teamId: string, campaignId?: string): Promise<string[]> {
    if (!campaignId) return [];
    const campaign = await prisma.campaign.findFirst({ where: { id: campaignId, teamId }, select: { icp: { select: { criteria: true } } } });
    const icp = readIcpProfile(campaign?.icp?.criteria);
    return [...new Set([...icp.roles, ...icp.budgetOwners])].slice(0, 10);
}

/**
 * Brings NetJana's website signals onto the team's leads that have a company domain (the given
 * leads, or every lead in the given campaign), then re-scores their ICP fit. One NetJana call per
 * request, so it fits the proxy's time limit: companiesLeft says how many are still to do.
 */
export async function refreshWebsiteSignals(teamId: string, scope: { leadIds?: string[]; campaignId?: string }) {
    const config = netjanaConfigFor(teamId);
    if (!config) throw new APIError("NetJana is not connected for this workspace.", 403, "NETJANA_NOT_CONNECTED");
    const leads = await prisma.lead.findMany({
        where: {
            teamId,
            domain: { not: null },
            ...(scope.leadIds ? { id: { in: scope.leadIds } } : {}),
            ...(scope.campaignId ? { campaignId: scope.campaignId } : {}),
        },
        select: { id: true, domain: true, enrichedData: true, campaign: { select: { icpId: true } } },
        take: 5000,
    });
    // Companies never checked, or checked longest ago, first.
    const checkedAt = (lead: (typeof leads)[number]) =>
        String(((lead.enrichedData as Record<string, unknown> | null)?.["websiteSignals"] as StoredWebsiteSignals | undefined)?.checkedAt ?? "");
    leads.sort((a, b) => checkedAt(a).localeCompare(checkedAt(b)));
    const allDomains = [...new Set(leads.map((l) => l.domain!.toLowerCase()))];
    const domains = allDomains.slice(0, SIGNAL_DOMAINS_PER_CALL);

    let found: Map<string, StoredWebsiteSignals>;
    let skipped = 0;
    let unreadable = 0;
    try {
        const answer: NetjanaSignalsAnswer = domains.length ? await askNetjanaForSignals(config, domains, await targetRolesFor(teamId, scope.campaignId)) : {};
        found = toStoredSignals(answer);
        skipped = typeof answer.skipped === "number" ? answer.skipped : 0;
        // Marked checked, so the next request moves on to other companies instead of retrying these.
        const now = new Date().toISOString();
        for (const f of answer.failed ?? []) {
            const domain = typeof f.domain === "string" ? f.domain.toLowerCase() : "";
            if (!domain || found.has(domain)) continue;
            found.set(domain, { domain, checkedAt: now, values: {}, unreadable: String(f.reason ?? "Could not be read").slice(0, 200) });
            unreadable++;
        }
    } catch (error) {
        console.error("[NetJana] signals failed:", error instanceof Error ? error.message : error);
        throw new APIError("NetJana did not answer. Try again in a minute.", 502, "NETJANA_UNAVAILABLE");
    }

    const byIcp = new Map<string, string[]>();
    let leadsUpdated = 0;
    for (const lead of leads) {
        const stored = found.get(lead.domain!.toLowerCase());
        if (!stored) continue;
        const enriched = (lead.enrichedData ?? {}) as Record<string, unknown>;
        await prisma.lead.update({ where: { id: lead.id }, data: { enrichedData: { ...enriched, websiteSignals: stored } as object } });
        leadsUpdated++;
        const icpId = lead.campaign?.icpId;
        if (icpId) byIcp.set(icpId, [...(byIcp.get(icpId) ?? []), lead.id]);
    }
    for (const [icpId, ids] of byIcp) await rescoreIcpLeads(teamId, icpId, ids);

    return {
        companies: domains.length,
        companiesChecked: found.size - unreadable,
        companiesUnreadable: unreadable,
        companiesLeft: allDomains.length - domains.length + skipped,
        leadsUpdated,
    };
}
