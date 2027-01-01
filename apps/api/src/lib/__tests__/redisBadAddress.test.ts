import { afterEach, describe, expect, it, vi } from "vitest";

// Uses the real ioredis on purpose: its constructor is what throws on a bad address.
vi.mock("@/lib/db", () => ({ prisma: { featureFlag: { findUnique: vi.fn().mockResolvedValue(null) } } }));

import { checkRateLimit } from "../rateLimit";
import { getRedisClient, getRedisStatus, resetRedisStateForTests } from "../redis";

describe("a badly formed REDIS_URL", () => {
    afterEach(() => {
        resetRedisStateForTests();
        vi.unstubAllEnvs();
        vi.restoreAllMocks();
    });

    it("leaves the API running without Redis and keeps the address out of the logs and status", async () => {
        vi.stubEnv("NODE_ENV", "production");
        vi.stubEnv("REDIS_URL", "redis://:hunter2@redis.example:notaport");
        const errorLog = vi.spyOn(console, "error").mockImplementation(() => undefined);

        expect(await getRedisClient()).toBeNull();
        expect(await getRedisClient()).toBeNull();

        const status = getRedisStatus();
        expect(status.state).toBe("unreachable");
        expect(status.nextRetryAt).not.toBeNull();
        expect(errorLog).toHaveBeenCalledTimes(1);
        expect(JSON.stringify([status, errorLog.mock.calls])).not.toContain("hunter2");

        const result = await checkRateLimit("1.2.3.4", { maxRequests: 2, windowMs: 60_000 } as any, "bad-address");
        expect(result.allowed).toBe(true);
    });
});
