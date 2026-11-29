import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({ cookie: undefined as string | undefined, consent: "granted" as string | undefined, cmsId: null as string | null }));
vi.mock("next/headers", () => ({ cookies: async () => ({ get: (name: string) => {
    const value = name === "_ga" ? m.cookie : name === "cmf_analytics_consent" ? m.consent : undefined;
    return value ? { value } : undefined;
} }) }));
vi.mock("@/lib/siteSettings", () => ({ getGa4MeasurementId: () => m.cmsId }));

import { gaClientId, trackServerSignUp } from "./serverSignUp";

const fetchMock = vi.fn(async () => new Response(null, { status: 204 }));

beforeEach(() => {
    vi.stubEnv("NEXT_PUBLIC_GA_MEASUREMENT_ID", "G-TEST");
    vi.stubEnv("GA_API_SECRET", "secret");
    vi.stubGlobal("fetch", fetchMock);
    fetchMock.mockClear();
    m.cookie = "GA1.1.123456789.1700000000";
    m.consent = "granted";
    m.cmsId = null;
});

afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
});

describe("server-side GA4 sign_up", () => {
    it("reads the client id from a _ga cookie and rejects anything else", () => {
        expect(gaClientId("GA1.1.123456789.1700000000")).toBe("123456789.1700000000");
        expect(gaClientId("GA1.2.5.6")).toBe("5.6");
        expect(gaClientId("garbage")).toBeNull();
        expect(gaClientId(undefined)).toBeNull();
    });

    it("sends sign_up with the sign-in method and no personal data", async () => {
        await trackServerSignUp("google");
        expect(fetchMock).toHaveBeenCalledTimes(1);
        const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
        expect(url).toContain("measurement_id=G-TEST");
        expect(JSON.parse(String(init.body))).toEqual({ client_id: "123456789.1700000000", events: [{ name: "sign_up", params: { method: "google", engagement_time_msec: 1 } }] });
    });

    it("sends nothing without analytics consent (no _ga cookie) or without the API secret", async () => {
        m.cookie = undefined;
        await trackServerSignUp("linkedin");
        m.cookie = "GA1.1.1.2";
        vi.stubEnv("GA_API_SECRET", "");
        await trackServerSignUp("linkedin");
        expect(fetchMock).not.toHaveBeenCalled();
    });

    it("sends nothing when a _ga cookie is left over but consent is not granted", async () => {
        m.consent = undefined;
        await trackServerSignUp("google");
        m.consent = "denied";
        await trackServerSignUp("google");
        expect(fetchMock).not.toHaveBeenCalled();
    });

    it("uses the CMS measurement ID first, like the browser tag", async () => {
        m.cmsId = "G-CMS";
        await trackServerSignUp("google");
        const [url] = fetchMock.mock.calls[0] as unknown as [string];
        expect(url).toContain("measurement_id=G-CMS");
    });

    it("does not wait for GA to answer", async () => {
        fetchMock.mockImplementationOnce(() => new Promise<Response>(() => undefined));
        await expect(trackServerSignUp("google")).resolves.toBeUndefined();
        expect(fetchMock).toHaveBeenCalledTimes(1);
    });

    it("never throws when GA is unreachable", async () => {
        fetchMock.mockRejectedValueOnce(new Error("offline"));
        await expect(trackServerSignUp("google")).resolves.toBeUndefined();
    });
});
