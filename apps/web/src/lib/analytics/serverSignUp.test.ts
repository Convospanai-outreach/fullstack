import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({ cookie: undefined as string | undefined }));
vi.mock("next/headers", () => ({ cookies: async () => ({ get: (name: string) => (name === "_ga" && m.cookie ? { value: m.cookie } : undefined) }) }));

import { gaClientId, trackServerSignUp } from "./serverSignUp";

const fetchMock = vi.fn(async () => new Response(null, { status: 204 }));

beforeEach(() => {
    vi.stubEnv("NEXT_PUBLIC_GA_MEASUREMENT_ID", "G-TEST");
    vi.stubEnv("GA_API_SECRET", "secret");
    vi.stubGlobal("fetch", fetchMock);
    fetchMock.mockClear();
    m.cookie = "GA1.1.123456789.1700000000";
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

    it("never throws when GA is unreachable", async () => {
        fetchMock.mockRejectedValueOnce(new Error("offline"));
        await expect(trackServerSignUp("google")).resolves.toBeUndefined();
    });
});
