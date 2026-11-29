import { generateKeyPairSync } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({ actor: vi.fn() }));
vi.mock("@/lib/superadmin/actor", () => ({ getSuperAdminActor: m.actor }));

import { reportMonths } from "@/lib/superadmin/searchReport";

const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
const serviceAccount = JSON.stringify({ client_email: "report@x.iam.gserviceaccount.com", private_key: privateKey.export({ type: "pkcs8", format: "pem" }) });
const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200 });
const get = (query = "") => new Request(`http://x/api/superadmin/search-report${query}`);

async function loadRoute() {
    vi.resetModules();
    return import("./route");
}

beforeEach(() => {
    m.actor.mockResolvedValue({ id: "sa1", email: "ops@x.test", enterpriseRole: "SUPER_ADMIN" });
});

afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
});

describe("superadmin search report", () => {
    it("picks the last full month and the one before it, across a year boundary", () => {
        const { month, previous } = reportMonths(new Date("2027-01-15T10:00:00Z"));
        expect(month).toEqual({ label: "December 2026", start: "2026-12-01", end: "2026-12-31" });
        expect(previous).toEqual({ label: "November 2026", start: "2026-11-01", end: "2026-11-30" });
    });

    it("requires a super admin", async () => {
        m.actor.mockResolvedValue(null);
        const { GET } = await loadRoute();
        expect((await GET(get())).status).toBe(401);
    });

    it("reports not connected without a service account and makes no Google calls", async () => {
        vi.stubEnv("SEARCH_REPORT_GOOGLE_SA_JSON", "");
        const fetchMock = vi.fn();
        vi.stubGlobal("fetch", fetchMock);
        const { GET } = await loadRoute();
        expect(await (await GET(get())).json()).toMatchObject({ connected: false });
        expect(fetchMock).not.toHaveBeenCalled();
    });

    it("signs in with the service account and returns Search Console and GA4 figures", async () => {
        vi.stubEnv("SEARCH_REPORT_GOOGLE_SA_JSON", serviceAccount);
        vi.stubEnv("SEARCH_REPORT_GA4_PROPERTY", "123");
        const fetchMock = vi.fn(async (url: string, init: RequestInit) => {
            if (url.includes("oauth2")) return json({ access_token: "tok" });
            const body = JSON.parse(String(init.body));
            if (url.includes("searchAnalytics")) {
                if (!body.dimensions.length) return json({ rows: [{ clicks: body.startDate.endsWith("-01") && body.startDate < "2026-10" ? 5 : 9, impressions: 100, ctr: 0.09, position: 12.5 }] });
                return json({ rows: [{ keys: [body.dimensions[0] === "query" ? "ai crm" : "https://craftmyfunnel.live/"], clicks: 3, impressions: 40, ctr: 0.075, position: 8 }] });
            }
            if (body.dimensions) return json({ rows: [{ dimensionValues: [{ value: "sign_up" }], metricValues: [{ value: "4" }] }, { dimensionValues: [{ value: "generate_lead" }], metricValues: [{ value: "2" }] }] });
            return json({ rows: [{ metricValues: [{ value: "300" }, { value: "210" }] }] });
        });
        vi.stubGlobal("fetch", fetchMock);
        const { GET } = await loadRoute();
        const report = await (await GET(get())).json();

        expect(report.connected).toBe(true);
        expect(report.search.topQueries[0]).toEqual({ key: "ai crm", clicks: 3, impressions: 40, position: 8 });
        expect(report.analytics.current).toEqual({ sessions: 300, users: 210, signUps: 4, leads: 2 });
        const tokenCall = fetchMock.mock.calls.find(([url]) => String(url).includes("oauth2"))!;
        const assertion = new URLSearchParams(String(tokenCall[1].body)).get("assertion")!;
        const claims = JSON.parse(Buffer.from(assertion.split(".")[1]!, "base64url").toString());
        expect(claims.scope).toContain("webmasters.readonly");
        expect(claims.scope).toContain("analytics.readonly");

        // A second load within the hour is served from the cache.
        const calls = fetchMock.mock.calls.length;
        await GET(get());
        expect(fetchMock.mock.calls.length).toBe(calls);
    });

    it("keeps the report when one source fails", async () => {
        vi.stubEnv("SEARCH_REPORT_GOOGLE_SA_JSON", serviceAccount);
        vi.stubEnv("SEARCH_REPORT_GA4_PROPERTY", "");
        vi.stubGlobal("fetch", vi.fn(async (url: string) => (url.includes("oauth2") ? json({ access_token: "tok" }) : new Response("no", { status: 403 }))));
        const { GET } = await loadRoute();
        const report = await (await GET(get())).json();
        expect(report).toMatchObject({ connected: true, search: { error: "Google API returned 403" }, analytics: null });
    });
});
