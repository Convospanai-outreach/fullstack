import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The contact route may send a server-side GA event only for a visitor who accepted analytics cookies.

const { mockSendViaSMTP } = vi.hoisted(() => ({ mockSendViaSMTP: vi.fn() }));
vi.mock("@/lib/email/smtpClient", () => ({ sendViaSMTP: mockSendViaSMTP }));
vi.mock("@/lib/db", () => ({ prisma: { enquiry: { create: vi.fn().mockResolvedValue({}) } } }));

import { POST } from "../../src/app/api/support/contact/route";

const KEYS = ["NEXT_PUBLIC_GA_MEASUREMENT_ID", "GA_API_SECRET", "TURNSTILE_SECRET_KEY"] as const;
const saved: Record<string, string | undefined> = {};
const body = { name: "Ada", email: "ada@example.com", subject: "Pricing", message: "Hello", ga_client_id: "123.456" };
const post = (payload: unknown) => POST(new Request("http://localhost/api/support/contact", { method: "POST", body: JSON.stringify(payload) }) as never);
const gaCalls = (fetchMock: ReturnType<typeof vi.fn>) => fetchMock.mock.calls.filter(([url]) => new URL(String(url)).hostname === "www.google-analytics.com");

describe("support contact: server-side GA event and analytics consent", () => {
    let fetchMock: ReturnType<typeof vi.fn>;
    beforeEach(() => {
        for (const key of KEYS) saved[key] = process.env[key];
        process.env["NEXT_PUBLIC_GA_MEASUREMENT_ID"] = "G-TEST";
        process.env["GA_API_SECRET"] = "secret";
        delete process.env["TURNSTILE_SECRET_KEY"];
        mockSendViaSMTP.mockResolvedValue({ success: true });
        fetchMock = vi.fn().mockResolvedValue({ ok: true, json: async () => ({}) });
        vi.stubGlobal("fetch", fetchMock);
    });
    afterEach(() => {
        for (const key of KEYS) {
            if (saved[key] === undefined) delete process.env[key];
            else process.env[key] = saved[key];
        }
        vi.unstubAllGlobals();
    });

    it("sends nothing to Google when the visitor has not accepted, even with a client id", async () => {
        await post(body);
        await post({ ...body, analytics_consent: false });
        expect(gaCalls(fetchMock)).toEqual([]);
    });

    it("sends the event when the visitor accepted analytics cookies", async () => {
        await post({ ...body, analytics_consent: true });
        expect(gaCalls(fetchMock)).toHaveLength(1);
    });

    it("sends nothing without a client id, even with consent", async () => {
        await post({ ...body, ga_client_id: "", analytics_consent: true });
        expect(gaCalls(fetchMock)).toEqual([]);
    });
});
