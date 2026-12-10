import { afterEach, describe, expect, it, vi } from "vitest";

const error = vi.hoisted(() => vi.fn());
vi.mock("@/lib/logger", () => ({ logger: { error, warn: vi.fn() } }));

import { fetchWithBackoff } from "./api-resilience";

afterEach(() => vi.unstubAllGlobals());

describe("fetchWithBackoff", () => {
    it("logs a failed address without its query", async () => {
        vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("down")));
        await expect(fetchWithBackoff("https://api.test/find?api_key=k&last_name=Rao", undefined, { retries: 0 })).rejects.toThrow("down");
        expect(error.mock.calls[0]![0]).toContain("https://api.test/find");
        expect(error.mock.calls[0]![0]).not.toContain("api_key");
    });
});
