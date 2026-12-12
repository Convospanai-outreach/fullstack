// Contacts held in NetJana, brought into this team's leads. Both directions end in importNetjanaContacts:
// "find in NetJana" (we ask, with an ICP) and the webhook (NetJana sends a segment).
import { prisma } from "@/lib/db";
import { Prisma } from "@prisma/client";
import { APIError } from "@/lib/apiResponse";
import { recordLeadDataSources, type LeadDataSourceInput } from "@/lib/crm/leadDataSource";
import { canonicalLinkedInProfileUrl, linkedInForStorage } from "@/lib/crm/linkedin";
import { extractDomainFromEmail, isSharedMailDomain, REGIONAL_WEBMAIL_DOMAIN, tryNormalizeDomain, WEBMAIL_DOMAINS } from "@/lib/crm/domain";
import { sameEmail } from "@/lib/crm/emailMatch";
import { readIcpProfile } from "@/modules/icp-builder/service/icpCriteria";
import { rescoreIcpLeads, SIGNAL_KEYS, targetRolesOf, type SignalKey, type StoredWebsiteSignals } from "@/modules/icp-builder/service/icpFit";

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
    email_status?: string | null;
    tags?: string[] | null;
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
    // The buyer and the budget owner are both worth reaching. NetJana takes 6 roles at most, so each
    // side keeps up to half and the other side's unused room is shared.
    const owners = icp.budgetOwners.filter((o) => !icp.roles.includes(o));
    const ownerRoom = Math.max(3, 6 - icp.roles.length);
    const roles = [...icp.roles.slice(0, 6 - Math.min(owners.length, ownerRoom)), ...owners.slice(0, ownerRoom)].slice(0, 6);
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

// A "Job Title" column is stored by NetJana as `jobtitle`; newer uploads may use `job_title`.
const TITLE_KEYS = ["job_title", "jobtitle"];
const customOf = (contact: NetjanaContact): Record<string, unknown> =>
    contact.custom && typeof contact.custom === "object" && !Array.isArray(contact.custom) ? contact.custom : {};
const jobTitleOf = (contact: NetjanaContact) => clean(customOf(contact)["job_title"]) ?? clean(customOf(contact)["jobtitle"]);

/** Everything NetJana knows beyond the lead's own columns. Only what is filled is kept. */
function intelligenceOf(contact: NetjanaContact) {
    const details = Object.fromEntries(
        Object.entries(customOf(contact))
            .filter(([key]) => !TITLE_KEYS.includes(key))
            .map(([key, value]) => [key, clean(value, 500)] as const)
            .filter((entry): entry is readonly [string, string] => !!entry[1])
            .slice(0, 40),
    );
    const tags = Array.isArray(contact.tags) ? contact.tags.map((t) => clean(t, 60)).filter((t): t is string => !!t).slice(0, 20) : [];
    const found = {
        contactId: contact.id,
        group: clean(contact.group),
        industry: clean(contact.industry),
        department: clean(contact.department),
        seniority: clean(contact.seniority),
        location: clean(contact.location),
        emailStatus: clean(contact.email_status, 40),
        tags: tags.length ? tags : undefined,
        score: typeof contact.score === "number" ? contact.score : undefined,
        details: Object.keys(details).length ? details : undefined,
    };
    return Object.fromEntries(Object.entries(found).filter(([, value]) => value !== undefined)) as Partial<typeof found>;
}

// The database does not keep key order, so compare with the keys sorted.
const sorted = (value: unknown): string =>
    JSON.stringify(value, (_key, v) => (v && typeof v === "object" && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).sort()) : v));

function companyDomainOf(email: string | undefined): string | undefined {
    const domain = email ? extractDomainFromEmail(email) : null;
    return domain && !isSharedMailDomain(domain) ? domain : undefined;
}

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
        domain: tryNormalizeDomain(clean(contact.domain)) ?? companyDomainOf(email),
        jobTitle: jobTitleOf(contact),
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

        const about = intelligenceOf(contact);
        const updatedAt = new Date().toISOString();
        let leadId: string;
        let written: Record<string, string>;

        if (existing) {
            // Only empty fields are filled: what the team already holds wins.
            written = Object.fromEntries(
                Object.entries(fields).filter(([key, value]) => value && !(existing as Record<string, unknown>)[key]),
            ) as Record<string, string>;
            const joinCampaign = campaignId && !existing.campaignId ? { campaignId } : {};
            const enriched = (existing.enrichedData ?? {}) as Record<string, unknown>;
            const { updatedAt: seenAt, ...before } = (enriched["netjanaData"] ?? {}) as Record<string, unknown>;
            // File columns merge by name: a narrower file must not remove what an earlier one brought.
            const details = { ...(before["details"] as Record<string, string> | undefined), ...about.details };
            const merged = { ...before, ...about, ...(Object.keys(details).length ? { details } : {}) };
            const learned = sorted(merged) !== sorted(before);
            // Still scored below: a retry of an import whose scoring failed finds nothing to change.
            if (!Object.keys(written).length && !joinCampaign.campaignId && !learned) { result.unchanged++; touched.push(existing.id); continue; }
            await prisma.lead.update({
                where: { id: existing.id },
                data: { ...written, ...joinCampaign, enrichedData: { ...enriched, netjanaData: { ...merged, updatedAt: learned ? updatedAt : seenAt } } },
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
                    enrichedData: { netjanaData: { ...about, updatedAt } },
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
        await prisma.campaign.update({ where: { id: campaignId }, data: { targetCount }, select: { icpId: true } });
    }
    // A changed lead is scored against the ICP of the campaign it is in, whether or not this import named one.
    if (touched.length) {
        const rows = await prisma.lead.findMany({ where: { teamId, id: { in: touched } }, select: { id: true, campaign: { select: { icpId: true } } } });
        const byIcp = new Map<string, string[]>();
        for (const row of rows) {
            const icpId = row.campaign?.icpId;
            if (icpId) byIcp.set(icpId, [...(byIcp.get(icpId) ?? []), row.id]);
        }
        for (const [icpId, ids] of byIcp) await rescoreIcpLeads(teamId, icpId, ids);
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
    skipped_domains?: string[];
};

export const SIGNAL_DOMAINS_PER_CALL = 200;

/**
 * NetJana's answer as what a lead stores, for every company it answered for: what it found (maybe
 * nothing), or that the site could not be read. Companies it skipped are left out and asked again.
 */
export function toStoredSignals(answer: NetjanaSignalsAnswer, now: string = new Date().toISOString(), targetRoles?: string[]): Map<string, StoredWebsiteSignals> {
    const skipped = new Set((answer.skipped_domains ?? []).map((d) => String(d).toLowerCase()));
    const out = new Map<string, StoredWebsiteSignals>();
    for (const company of answer.companies ?? []) {
        const domain = typeof company.domain === "string" ? company.domain.toLowerCase() : "";
        if (!domain || skipped.has(domain)) continue;
        const values: StoredWebsiteSignals["values"] = {};
        let observedAt = "";
        for (const signal of Array.isArray(company.signals) ? company.signals : []) {
            if (!(SIGNAL_KEYS as readonly string[]).includes(signal.signal_key) || typeof signal.value?.present !== "boolean") continue;
            values[signal.signal_key as SignalKey] = {
                present: signal.value.present,
                ...(typeof signal.value.number === "number" ? { number: signal.value.number } : {}),
                evidenceUrl: typeof signal.evidence_url === "string" ? signal.evidence_url : null,
            };
            if (typeof signal.observed_at === "string" && signal.observed_at > observedAt) observedAt = signal.observed_at;
        }
        out.set(domain, { domain, checkedAt: now, ...(observedAt ? { observedAt } : {}), ...(targetRoles ? { targetRoles } : {}), values });
    }
    for (const f of answer.failed ?? []) {
        const domain = typeof f.domain === "string" ? f.domain.toLowerCase() : "";
        if (!domain || skipped.has(domain)) continue;
        const known = out.get(domain);
        // Older readings still count; only a site NetJana has never read is unreadable.
        if (known && Object.keys(known.values).length) continue;
        out.set(domain, { domain, checkedAt: now, values: {}, unreadable: String(f.reason ?? "Could not be read").slice(0, 200) });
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
    return targetRolesOf(icp);
}

/**
 * Brings NetJana's website signals onto the team's leads that have a company domain (the given
 * leads, or every lead in the given campaign), then re-scores their ICP fit. One NetJana call per
 * request, so it fits the proxy's time limit: companiesLeft says how many are still to do.
 */
export async function refreshWebsiteSignals(teamId: string, scope: { leadIds?: string[]; campaignId?: string }) {
    const config = netjanaConfigFor(teamId);
    if (!config) throw new APIError("NetJana is not connected for this workspace.", 403, "NETJANA_NOT_CONNECTED");

    const inScope = Prisma.sql`"teamId" = ${teamId} AND "domain" IS NOT NULL
        AND NOT ("domain" = ANY(${[...WEBMAIL_DOMAINS]}::text[])) AND "domain" !~ ${REGIONAL_WEBMAIL_DOMAIN.source}
        ${scope.campaignId ? Prisma.sql`AND "campaignId" = ${scope.campaignId}` : Prisma.empty}
        ${scope.leadIds ? Prisma.sql`AND "id" = ANY(${scope.leadIds}::text[])` : Prisma.empty}`;
    // When a lead's signals were stored, or '' when never, or when read from a domain it no longer has.
    const checkedAt = Prisma.sql`CASE WHEN "enrichedData"::jsonb #>> '{websiteSignals,domain}' = "domain"
        THEN COALESCE("enrichedData"::jsonb #>> '{websiteSignals,checkedAt}', '') ELSE '' END`;
    const uncheckedCompanies = async () => {
        const [row] = await prisma.$queryRaw<{ n: bigint | number }[]>`
            SELECT COUNT(*) AS n FROM (
                SELECT "domain" FROM "Lead" WHERE ${inScope} GROUP BY "domain" HAVING MIN(${checkedAt}) = ''
            ) unchecked`;
        return Number(row?.n ?? 0);
    };

    // Companies never checked first, then those checked longest ago. While some were never checked,
    // only those are picked, so a run of several requests does not count the same company twice.
    const todo = await uncheckedCompanies();
    const picked = await prisma.$queryRaw<{ domain: string }[]>`
        SELECT "domain" FROM "Lead" WHERE ${inScope}
        GROUP BY "domain" ORDER BY MIN(${checkedAt}) ASC, "domain" ASC
        LIMIT ${Math.min(todo || SIGNAL_DOMAINS_PER_CALL, SIGNAL_DOMAINS_PER_CALL)}`;
    const domains = picked.map((r) => r.domain);

    let found: Map<string, StoredWebsiteSignals>;
    try {
        const roles = domains.length ? await targetRolesFor(teamId, scope.campaignId) : [];
        found = domains.length ? toStoredSignals(await askNetjanaForSignals(config, domains, roles), undefined, roles) : new Map();
    } catch (error) {
        console.error("[NetJana] signals failed:", error instanceof Error ? error.message : error);
        throw new APIError("NetJana did not answer. Try again in a minute.", 502, "NETJANA_UNAVAILABLE");
    }

    // One write per company, to every lead in scope at that domain. jsonb_set keeps every other
    // enrichedData key as the database has it now.
    const written = await prisma.$transaction(
        domains
            .filter((d) => found.has(d.toLowerCase()))
            .map((d) => {
                const signals = found.get(d.toLowerCase())!;
                return prisma.$queryRaw<{ id: string; campaignId: string | null }[]>`
                UPDATE "Lead"
                SET "enrichedData" = jsonb_set(
                        CASE WHEN jsonb_typeof("enrichedData"::jsonb) = 'object' THEN "enrichedData"::jsonb ELSE '{}'::jsonb END,
                        '{websiteSignals}',
                        CASE WHEN ${Boolean(signals.unreadable)}::boolean
                                AND "enrichedData"::jsonb #>> '{websiteSignals,domain}' = ${d}
                                AND COALESCE("enrichedData"::jsonb #> '{websiteSignals,values}', '{}'::jsonb) <> '{}'::jsonb
                            THEN ("enrichedData"::jsonb -> 'websiteSignals') || jsonb_build_object('checkedAt', ${signals.checkedAt}::text, 'failedAt', ${signals.checkedAt}::text)
                            ELSE ${JSON.stringify({ ...signals, domain: d })}::jsonb END, true)
                WHERE ${inScope} AND "domain" = ${d}
                RETURNING "id", "campaignId"`;
            }),
    );
    const updated = written.flat();

    const campaignIds = [...new Set(updated.map((l) => l.campaignId).filter((c): c is string => !!c))];
    const icpOf = new Map(
        campaignIds.length
            ? (await prisma.campaign.findMany({ where: { id: { in: campaignIds }, teamId }, select: { id: true, icpId: true } })).map((c) => [c.id, c.icpId])
            : [],
    );
    const byIcp = new Map<string, string[]>();
    for (const lead of updated) {
        const icpId = lead.campaignId ? icpOf.get(lead.campaignId) : null;
        if (icpId) byIcp.set(icpId, [...(byIcp.get(icpId) ?? []), lead.id]);
    }
    for (const [icpId, ids] of byIcp) await rescoreIcpLeads(teamId, icpId, ids);

    const unreadable = [...found.values()].filter((s) => s.unreadable).length;
    return {
        companies: domains.length,
        companiesChecked: found.size - unreadable,
        companiesUnreadable: unreadable,
        companiesLeft: await uncheckedCompanies(),
        leadsUpdated: updated.length,
    };
}
