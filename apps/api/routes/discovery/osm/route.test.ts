import { beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({
    context: vi.fn(),
    authorize: vi.fn(),
    limiter: { check: vi.fn() },
    enabled: vi.fn(),
    remaining: vi.fn(),
    importLeads: vi.fn(),
}));

vi.mock("@/lib/auth", () => ({ getCurrentContext: m.context }));
vi.mock("@/lib/permissions", () => ({ authorizeRole: m.authorize, TeamRole: { MEMBER: "MEMBER" } }));
vi.mock("@/lib/rate-limit", () => ({ osmDiscoveryLimiter: m.limiter }));
vi.mock("@/modules/discovery/osm/osmLeadImport", () => ({
    importOsmLeads: m.importLeads, isOsmDiscoveryEnabled: m.enabled, remainingToday: m.remaining,
    OSM_DAILY_LEAD_CAP: 200, OSM_DEFAULT_RADIUS_KM: 5, OSM_MAX_RADIUS_KM: 25,
}));

import { GET, POST } from "./route";

const post = (body: unknown) => POST(new Request("http://localhost/discovery/osm", { method: "POST", body: JSON.stringify(body) }));

describe("/discovery/osm", () => {
    beforeEach(() => {
        vi.clearAllMocks();
        m.context.mockResolvedValue({ userId: "u1", teamId: "t1" });
        m.enabled.mockResolvedValue(true);
        m.limiter.check.mockReturnValue({ isRateLimited: false });
        m.remaining.mockResolvedValue(150);
        m.importLeads.mockResolvedValue({ created: 3 });
    });

    it("GET says only that it is off when the switch is off", async () => {
        m.enabled.mockResolvedValue(false);
        expect(await (await GET(new Request("http://localhost/discovery/osm"))).json()).toEqual({ enabled: false });
    });

    it("GET lists the choices and today's allowance when on", async () => {
        const body = await (await GET(new Request("http://localhost/discovery/osm"))).json();
        expect(body).toMatchObject({ enabled: true, dailyCap: 200, remainingToday: 150, attribution: "© OpenStreetMap contributors" });
        expect(body.cities).toContain("Mumbai");
        expect(body.terms).toContain("dentist");
    });

    it("POST imports for the caller's team as a member", async () => {
        const res = await post({ term: "dentist", city: "Pune", radiusKm: "10", teamId: "other-team" });
        expect(res.status).toBe(200);
        expect(m.authorize).toHaveBeenCalledWith("u1", "t1", "MEMBER");
        expect(m.importLeads).toHaveBeenCalledWith({ teamId: "t1", term: "dentist", city: "Pune", radiusKm: 10 });
    });

    it("POST refuses when the switch is off, and when rate limited", async () => {
        m.enabled.mockResolvedValueOnce(false);
        expect((await post({ term: "dentist", city: "Pune" })).status).toBe(403);
        m.limiter.check.mockReturnValueOnce({ isRateLimited: true });
        expect((await post({ term: "dentist", city: "Pune" })).status).toBe(429);
        expect(m.importLeads).not.toHaveBeenCalled();
    });

    it("POST refuses a signed-out caller", async () => {
        m.context.mockResolvedValue({ userId: null, teamId: null });
        expect((await post({})).status).toBe(401);
    });
});
