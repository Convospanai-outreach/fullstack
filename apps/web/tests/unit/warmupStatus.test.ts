import { describe, expect, it } from "vitest";
import { describeWarmup, type WarmupDomain } from "@/lib/warmupStatus";

const base: WarmupDomain = { sendingDomain: "a.com", warmupEmail: "w@a.com", warmupStartedAt: "2026-12-01T00:00:00Z", lastHealthScore: 95, lastSyncedAt: null, hold: null };
const now = new Date("2026-12-06T12:00:00Z");

describe("describeWarmup", () => {
    it("says it is waiting before Instantly has started", () => {
        expect(describeWarmup({ ...base, warmupStartedAt: null }, 14, now)).toMatch(/Waiting/);
    });
    it("shows the day and the ready date while the domain is too young", () => {
        const text = describeWarmup({ ...base, hold: { code: "WARMUP_TOO_YOUNG", message: "" } }, 14, now);
        expect(text).toMatch(/day 6 of 14/);
        expect(text).toMatch(/Ready around/);
    });
    it("explains a low score without a date", () => {
        const text = describeWarmup({ ...base, lastHealthScore: 70, hold: { code: "WARMUP_LOW_SCORE", message: "" } }, 14, now);
        expect(text).toMatch(/70/);
        expect(text).toMatch(/resumes/);
    });
    it("says ready when nothing holds it", () => {
        expect(describeWarmup(base, 14, now)).toMatch(/Ready to send.*score 95/);
    });
});
