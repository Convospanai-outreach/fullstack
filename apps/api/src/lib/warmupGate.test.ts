import { describe, expect, it } from "vitest";
import { warmupSendHold } from "./preSendCheck";

const now = new Date("2026-12-20T00:00:00Z");
const base = { now, minDays: 14, minScore: 90, override: false };
const daysAgo = (n: number) => new Date(now.getTime() - n * 86_400_000);

describe("warmupSendHold", () => {
    it("holds a domain whose warm-up has not started", () => {
        expect(warmupSendHold({ ...base, warmupStartedAt: null, lastHealthScore: 99 })?.code).toBe("WARMUP_TOO_YOUNG");
    });

    it("holds a domain under the minimum days, naming the days", () => {
        const hold = warmupSendHold({ ...base, warmupStartedAt: daysAgo(5), lastHealthScore: 99 });
        expect(hold?.code).toBe("WARMUP_TOO_YOUNG");
        expect(hold?.message).toContain("5 of the 14");
    });

    it("holds an old enough domain with a low or missing health score", () => {
        expect(warmupSendHold({ ...base, warmupStartedAt: daysAgo(20), lastHealthScore: 72 })?.code).toBe("WARMUP_LOW_SCORE");
        expect(warmupSendHold({ ...base, warmupStartedAt: daysAgo(20), lastHealthScore: null })?.code).toBe("WARMUP_LOW_SCORE");
    });

    it("lets a warmed, healthy domain send, at exactly the thresholds", () => {
        expect(warmupSendHold({ ...base, warmupStartedAt: daysAgo(14), lastHealthScore: 90 })).toBeNull();
    });

    it("lets any domain send when a team admin override is on", () => {
        expect(warmupSendHold({ ...base, override: true, warmupStartedAt: null, lastHealthScore: null })).toBeNull();
    });
});
