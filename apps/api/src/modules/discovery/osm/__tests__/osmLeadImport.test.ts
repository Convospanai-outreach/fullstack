import { beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({
    discover: vi.fn(),
    count: vi.fn(),
    findMany: vi.fn(),
    create: vi.fn(),
    flag: vi.fn(),
    provenance: vi.fn(),
}));

vi.mock("@/lib/db", () => ({
    prisma: {
        lead: { count: m.count, findMany: m.findMany, create: m.create },
        featureFlag: { findUnique: m.flag },
    },
}));
vi.mock("@/lib/crm/leadDataSource", () => ({ recordLeadDataSources: m.provenance }));
vi.mock("../osmDiscovery", () => ({ createOsmDiscovery: () => ({ discover: m.discover }), OSM_ATTRIBUTION: "© OpenStreetMap contributors" }));

import { importOsmLeads, isOsmDiscoveryEnabled, OSM_DAILY_LEAD_CAP } from "../osmLeadImport";
import { OverpassError } from "../overpassClient";
import { findCity } from "../cities";

function candidate(over: Record<string, unknown> = {}) {
    return {
        source: "osm", osmRef: "node/1", company: "Smile Dental", phone: "+91 98450 00000", website: "https://smile.example",
        domain: "smile.example", email: null, address: "12 MG Road, Bengaluru", category: "amenity=dentist", openingHours: null, lat: 12.97, lon: 77.59,
        ...over,
    };
}

function found(candidates: unknown[]) {
    return { ok: true, candidates, truncated: false, cached: false, attribution: "© OpenStreetMap contributors", stats: { total: candidates.length, withWebsite: 0, withPhone: 0, withEmail: 0 } };
}

describe("OSM lead import", () => {
    beforeEach(() => {
        vi.clearAllMocks();
        m.count.mockResolvedValue(0);
        m.findMany.mockResolvedValue([]);
        m.create.mockImplementation(async () => ({ id: `lead-${m.create.mock.calls.length}` }));
        m.discover.mockResolvedValue(found([candidate()]));
    });

    it("is off unless the superadmin switch is on", async () => {
        m.flag.mockResolvedValueOnce(null);
        expect(await isOsmDiscoveryEnabled()).toBe(false);
        m.flag.mockResolvedValueOnce({ isEnabled: true });
        expect(await isOsmDiscoveryEnabled()).toBe(true);
    });

    it("creates a NEW lead with no campaign or lawful basis, linked to the OSM entry, around the city centre", async () => {
        const result = await importOsmLeads({ teamId: "t1", term: "dentist", city: "bangalore" });

        expect(m.discover).toHaveBeenCalledWith(expect.objectContaining({ term: "dentist", area: { lat: 12.9716, lon: 77.5946, radiusMeters: 5000 } }));
        const data = m.create.mock.calls[0]![0].data;
        expect(data).toEqual({
            teamId: "t1", company: "Smile Dental", phone: "+91 98450 00000", email: undefined, domain: "smile.example",
            location: "12 MG Road, Bengaluru", source: "osm", sourceUrl: "https://www.openstreetmap.org/node/1", status: "NEW",
        });
        expect(data).not.toHaveProperty("campaignId");
        expect(data).not.toHaveProperty("lawfulBasis");
        expect(m.provenance).toHaveBeenCalledWith(expect.arrayContaining([expect.objectContaining({ field: "company", source: "OSM" })]));
        expect(result).toMatchObject({ city: "Bengaluru", created: 1, alreadyInLeads: 0, overCap: 0, remainingToday: OSM_DAILY_LEAD_CAP - 1, attribution: "© OpenStreetMap contributors" });
    });

    it("skips businesses the team already has, by OSM link, domain or email", async () => {
        m.discover.mockResolvedValue(found([
            candidate({ osmRef: "node/1", domain: null }),
            candidate({ osmRef: "node/2", domain: "known.example" }),
            candidate({ osmRef: "node/3", domain: null, email: "hi@known.example" }),
            candidate({ osmRef: "node/4", domain: "new.example" }),
        ]));
        m.findMany.mockResolvedValue([
            { sourceUrl: "https://www.openstreetmap.org/node/1", domain: null, email: null },
            { sourceUrl: null, domain: "known.example", email: "hi@known.example" },
        ]);

        const result = await importOsmLeads({ teamId: "t1", term: "dentist", city: "Pune" });

        expect(m.findMany.mock.calls[0]![0].where.teamId).toBe("t1");
        expect(m.create).toHaveBeenCalledTimes(1);
        expect(m.create.mock.calls[0]![0].data.sourceUrl).toBe("https://www.openstreetmap.org/node/4");
        expect(result).toMatchObject({ created: 1, alreadyInLeads: 3 });
    });

    it("never stores a social-profile host as the lead's domain", async () => {
        m.discover.mockResolvedValue(found([candidate({ website: "https://facebook.com/smile", domain: "facebook.com" })]));

        await importOsmLeads({ teamId: "t1", term: "dentist", city: "Pune" });

        expect(m.create.mock.calls[0]![0].data.domain).toBeUndefined();
    });

    it("treats a subdomain of a social host (m.facebook.com) the same way", async () => {
        m.discover.mockResolvedValue(found([candidate({ website: "https://m.facebook.com/smile", domain: "m.facebook.com" })]));

        await importOsmLeads({ teamId: "t1", term: "dentist", city: "Pune" });

        expect(m.create.mock.calls[0]![0].data.domain).toBeUndefined();
    });

    it("stops at the team's daily cap", async () => {
        m.count.mockResolvedValue(OSM_DAILY_LEAD_CAP - 1);
        m.discover.mockResolvedValue(found([candidate({ osmRef: "node/1", domain: "a.example" }), candidate({ osmRef: "node/2", domain: "b.example" })]));

        const result = await importOsmLeads({ teamId: "t1", term: "dentist", city: "Pune" });

        expect(m.create).toHaveBeenCalledTimes(1);
        expect(result).toMatchObject({ created: 1, overCap: 1, remainingToday: 0 });
    });

    it("refuses when the cap is already used, without calling OpenStreetMap", async () => {
        m.count.mockResolvedValue(OSM_DAILY_LEAD_CAP);

        await expect(importOsmLeads({ teamId: "t1", term: "dentist", city: "Pune" })).rejects.toMatchObject({ statusCode: 429, code: "DAILY_CAP_REACHED" });
        expect(m.discover).not.toHaveBeenCalled();
    });

    it.each([
        [{ city: "Atlantis" }, 400, "UNSUPPORTED_CITY"],
        [{ radiusKm: 0 }, 400, "BAD_RADIUS"],
        [{ radiusKm: 26 }, 400, "BAD_RADIUS"],
        [{ radiusKm: Number.NaN }, 400, "BAD_RADIUS"],
    ])("rejects bad input %j", async (over, status, code) => {
        await expect(importOsmLeads({ teamId: "t1", term: "dentist", city: "Pune", ...over })).rejects.toMatchObject({ statusCode: status, code });
        expect(m.create).not.toHaveBeenCalled();
    });

    it("explains an unsupported business type, a missing Overpass server and an Overpass failure", async () => {
        m.discover.mockResolvedValueOnce({ ok: false, reason: "unsupported_term", term: "yoga" });
        await expect(importOsmLeads({ teamId: "t1", term: "yoga", city: "Pune" })).rejects.toMatchObject({ statusCode: 400, code: "UNSUPPORTED_TERM" });

        m.discover.mockResolvedValueOnce({ ok: false, reason: "overpass_url_missing" });
        await expect(importOsmLeads({ teamId: "t1", term: "dentist", city: "Pune" })).rejects.toMatchObject({ statusCode: 503, code: "OSM_NOT_CONFIGURED" });

        m.discover.mockRejectedValueOnce(new OverpassError("busy", 429));
        await expect(importOsmLeads({ teamId: "t1", term: "dentist", city: "Pune" })).rejects.toMatchObject({ statusCode: 502, code: "OSM_UNAVAILABLE" });
        expect(m.create).not.toHaveBeenCalled();
    });

    it("finds cities by their old names", () => {
        expect(findCity(" Bombay ")?.name).toBe("Mumbai");
        expect(findCity("gurgaon")?.name).toBe("Gurugram");
        expect(findCity("constructor")).toBeNull();
    });
});
