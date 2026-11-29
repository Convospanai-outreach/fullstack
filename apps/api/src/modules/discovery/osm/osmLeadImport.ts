// Turns an OpenStreetMap search (term + city) into leads for a team. Off unless the superadmin
// switch "osm_discovery" is on. Leads are created as NEW, outside any campaign, so nothing is sent
// until a person adds them to one. They carry no lawful basis: OSM contributors published these
// details, not the business itself, so the DPDP send gate (when on) blocks them until there is consent.
import { prisma } from "@/lib/db";
import { APIError } from "@/lib/apiResponse";
import { recordLeadDataSources, type LeadDataSourceInput } from "@/lib/crm/leadDataSource";
import { createOsmDiscovery, OSM_ATTRIBUTION } from "./osmDiscovery";
import { OverpassError } from "./overpassClient";
import { SHARED_HOSTS } from "./normalize";
import { findCity } from "./cities";

export const OSM_DISCOVERY_SWITCH = "osm_discovery";
export const OSM_DAILY_LEAD_CAP = 200;
export const OSM_DEFAULT_RADIUS_KM = 5;
export const OSM_MAX_RADIUS_KM = 25;
const LEAD_SOURCE = "osm";

export async function isOsmDiscoveryEnabled() {
    const row = await prisma.featureFlag.findUnique({ where: { key: OSM_DISCOVERY_SWITCH }, select: { isEnabled: true } });
    return row?.isEnabled === true;
}

// One per process, so the 7-day query cache and the gap between Overpass requests are shared by every team.
const discovery = createOsmDiscovery();

export function osmUrl(osmRef: string) {
    return `https://www.openstreetmap.org/${osmRef}`;
}

export async function remainingToday(teamId: string, now = new Date()) {
    const dayStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
    const used = await prisma.lead.count({ where: { teamId, source: LEAD_SOURCE, createdAt: { gte: dayStart } } });
    return Math.max(0, OSM_DAILY_LEAD_CAP - used);
}

export async function importOsmLeads(input: { teamId: string; term: string; city: string; radiusKm?: number }) {
    const { teamId } = input;
    const city = findCity(String(input.city ?? ""));
    if (!city) throw new APIError("Pick a city from the list.", 400, "UNSUPPORTED_CITY");
    const radiusKm = input.radiusKm ?? OSM_DEFAULT_RADIUS_KM;
    if (typeof radiusKm !== "number" || !Number.isFinite(radiusKm) || radiusKm < 1 || radiusKm > OSM_MAX_RADIUS_KM) {
        throw new APIError(`Radius must be between 1 and ${OSM_MAX_RADIUS_KM} km.`, 400, "BAD_RADIUS");
    }

    const remaining = await remainingToday(teamId);
    if (remaining === 0) {
        throw new APIError(`Your team has added ${OSM_DAILY_LEAD_CAP} leads from OpenStreetMap today. Try again tomorrow.`, 429, "DAILY_CAP_REACHED");
    }

    let result;
    try {
        result = await discovery.discover({ term: String(input.term ?? ""), area: { lat: city.lat, lon: city.lon, radiusMeters: radiusKm * 1000 }, maxResults: 500 });
    } catch (error) {
        if (error instanceof OverpassError) throw new APIError("OpenStreetMap search is unavailable right now. Try again in a few minutes.", 502, "OSM_UNAVAILABLE");
        throw error;
    }
    if (!result.ok) {
        if (result.reason === "unsupported_term") throw new APIError("That business type isn't supported yet. Pick one from the list.", 400, "UNSUPPORTED_TERM");
        throw new APIError("OpenStreetMap search isn't set up on this server.", 503, "OSM_NOT_CONFIGURED");
    }

    // A social-profile host is shared by many businesses, so it is never stored as a lead's domain.
    const candidates = result.candidates.map(c => ({ ...c, domain: c.domain && SHARED_HOSTS.has(c.domain) ? null : c.domain }));
    const urls = candidates.map(c => osmUrl(c.osmRef));
    const domains = candidates.flatMap(c => (c.domain ? [c.domain] : []));
    const emails = candidates.flatMap(c => (c.email ? [c.email] : []));
    const existing = await prisma.lead.findMany({
        where: {
            teamId,
            OR: [
                { sourceUrl: { in: urls } },
                ...(domains.length ? [{ domain: { in: domains } }] : []),
                ...(emails.length ? [{ email: { in: emails } }] : []),
            ],
        },
        select: { sourceUrl: true, domain: true, email: true },
    });
    const known = new Set(existing.flatMap(l => [l.sourceUrl, l.domain, l.email?.toLowerCase()]).filter((v): v is string => !!v));

    let created = 0;
    let alreadyInLeads = 0;
    for (const c of candidates) {
        if (created >= remaining) break;
        const sourceUrl = osmUrl(c.osmRef);
        if (known.has(sourceUrl) || (c.domain && known.has(c.domain)) || (c.email && known.has(c.email))) {
            alreadyInLeads++;
            continue;
        }
        const lead = await prisma.lead.create({
            data: {
                teamId,
                company: c.company,
                phone: c.phone ?? undefined,
                email: c.email ?? undefined,
                domain: c.domain ?? undefined,
                location: c.address ?? city.name,
                source: LEAD_SOURCE,
                sourceUrl,
                status: "NEW",
            },
            select: { id: true },
        });
        const provenance: LeadDataSourceInput[] = [{ leadId: lead.id, field: "company", source: "OSM", value: c.company }];
        if (c.phone) provenance.push({ leadId: lead.id, field: "phone", source: "OSM", value: c.phone });
        if (c.email) provenance.push({ leadId: lead.id, field: "email", source: "OSM", value: c.email });
        if (c.domain) provenance.push({ leadId: lead.id, field: "domain", source: "OSM", value: c.domain });
        await recordLeadDataSources(provenance);
        for (const key of [sourceUrl, c.domain, c.email]) if (key) known.add(key);
        created++;
    }

    return {
        city: city.name,
        created,
        alreadyInLeads,
        // Found but not added because the daily cap was reached.
        overCap: candidates.length - created - alreadyInLeads,
        remainingToday: remaining - created,
        truncated: result.truncated,
        stats: result.stats,
        attribution: OSM_ATTRIBUTION,
    };
}
