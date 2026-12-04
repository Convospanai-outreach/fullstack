import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { enableWarmup, getWarmupHealth, InstantlyError, listAccounts } from "./client";

const KEY = "sk_secret_instantly_key_123";
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

describe("instantly client", () => {
    const fetchMock = vi.fn();
    beforeEach(() => {
        vi.useFakeTimers();
        vi.stubGlobal("fetch", fetchMock);
        fetchMock.mockReset();
    });
    afterEach(() => {
        vi.useRealTimers();
        vi.unstubAllGlobals();
    });

    it("lists accounts across pages with bearer auth and maps the warm-up fields", async () => {
        fetchMock
            .mockResolvedValueOnce(json({ items: [{ email: "A@x.com", warmup_status: 1, timestamp_warmup_start: "2026-12-01T00:00:00Z", stat_warmup_score: 80 }], next_starting_after: "cur1" }))
            .mockResolvedValueOnce(json({ items: [{ email: "b@x.com", warmup_status: 0, timestamp_warmup_start: null }] }));
        const accounts = await listAccounts(KEY);
        expect(accounts.map((a) => a.email)).toEqual(["a@x.com", "b@x.com"]);
        expect(accounts[0]?.warmupStartedAt?.toISOString()).toBe("2026-12-01T00:00:00.000Z");
        expect(accounts[1]?.warmupStartedAt).toBeNull();
        const [url, init] = fetchMock.mock.calls[1] as [string, RequestInit];
        expect(url).toContain("/api/v2/accounts?");
        expect(url).toContain("starting_after=cur1");
        expect((init.headers as Record<string, string>)["Authorization"]).toBe(`Bearer ${KEY}`);
    });

    it("fails instead of returning a partial list when more pages remain than it reads", async () => {
        fetchMock.mockImplementation(async () => json({ items: [{ email: "a@x.com" }], next_starting_after: "more" }));
        await expect(listAccounts(KEY)).rejects.toBeInstanceOf(InstantlyError);
        expect(fetchMock).toHaveBeenCalledTimes(20);
    });

    it("posts the emails to enable warm-up", async () => {
        fetchMock.mockResolvedValueOnce(json({ id: "job" }));
        await enableWarmup(KEY, ["w@x.com"]);
        const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
        expect(url).toBe("https://api.instantly.ai/api/v2/accounts/warmup/enable");
        expect(init.method).toBe("POST");
        expect(JSON.parse(String(init.body))).toEqual({ emails: ["w@x.com"] });
    });

    it("reads health_score per email, and null when Instantly has none", async () => {
        fetchMock.mockResolvedValueOnce(json({ aggregate_data: { "a@x.com": { health_score: 93 } } }));
        expect(await getWarmupHealth(KEY, ["a@x.com", "b@x.com"])).toEqual([
            { email: "a@x.com", healthScore: 93 },
            { email: "b@x.com", healthScore: null },
        ]);
        expect(await getWarmupHealth(KEY, [])).toEqual([]);
    });

    it("does not retry a 401 and keeps the key out of the error", async () => {
        fetchMock.mockResolvedValue(json({ error: "bad" }, 401));
        const error = await listAccounts(KEY).catch((e) => e);
        expect(error).toBeInstanceOf(InstantlyError);
        expect(error.status).toBe(401);
        expect(String(error.message)).not.toContain(KEY);
        expect(fetchMock).toHaveBeenCalledTimes(1);
    });

    it("retries a 500 and then succeeds", async () => {
        fetchMock.mockResolvedValueOnce(json({}, 500)).mockResolvedValueOnce(json({ items: [] }));
        const pending = listAccounts(KEY);
        await vi.runAllTimersAsync();
        expect(await pending).toEqual([]);
        expect(fetchMock).toHaveBeenCalledTimes(2);
    });

    it("gives up after bounded attempts on repeated 429", async () => {
        fetchMock.mockResolvedValue(json({}, 429));
        const pending = listAccounts(KEY).catch((e) => e);
        await vi.runAllTimersAsync();
        expect(await pending).toBeInstanceOf(InstantlyError);
        expect(fetchMock).toHaveBeenCalledTimes(3);
    });

    it("turns a timeout into a clear error without the key", async () => {
        fetchMock.mockImplementation((_url: string, init: RequestInit) => new Promise((_resolve, reject) => {
            init.signal?.addEventListener("abort", () => reject(Object.assign(new Error("aborted"), { name: "AbortError" })));
        }));
        const pending = listAccounts(KEY).catch((e) => e);
        await vi.runAllTimersAsync();
        const error = await pending;
        expect(error).toBeInstanceOf(InstantlyError);
        expect(error.message).toBe("Instantly request timed out");
        expect(error.message).not.toContain(KEY);
    });
});
