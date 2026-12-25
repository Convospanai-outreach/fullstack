import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { context, authorizeRole, flag, getGrowthPulse } = vi.hoisted(() => ({ context: vi.fn(), authorizeRole: vi.fn(), flag: vi.fn(), getGrowthPulse: vi.fn() }));
vi.mock("@/lib/auth", () => ({ getCurrentContext: context }));
vi.mock("@/lib/permissions", () => ({ authorizeRole, TeamRole: { VIEWER: "VIEWER" } }));
vi.mock("@/lib/db", () => ({ prisma: { featureFlag: { findUnique: flag } } }));
vi.mock("@/modules/growth/growthPulse", () => ({ getGrowthPulse }));

import { GET } from "./route";
import { APIError } from "@/lib/apiResponse";

// Thursday 24 Dec 2026, 14:15 in India.
const NOW = new Date("2026-12-24T08:45:00.000Z");
const get = (query = "") => GET(new Request(`http://localhost/analytics/pulse${query}`));

describe("GET /analytics/pulse", () => {
    beforeEach(() => {
        vi.clearAllMocks();
        vi.useFakeTimers({ now: NOW, toFake: ["Date"] });
        context.mockResolvedValue({ userId: "u", teamId: "A" });
        authorizeRole.mockResolvedValue(undefined);
        flag.mockResolvedValue({ isEnabled: true });
        getGrowthPulse.mockResolvedValue({ headline: "x" });
    });
    afterEach(() => { vi.useRealTimers(); });

    it("is not there while the switch is off or unset", async () => {
        for (const row of [null, { isEnabled: false }]) {
            flag.mockResolvedValue(row);
            expect((await get()).status).toBe(404);
        }
        expect(flag).toHaveBeenCalledWith({ where: { key: "growth_pulse" }, select: { isEnabled: true } });
        expect(getGrowthPulse).not.toHaveBeenCalled();
    });

    it("shows a viewer the last full week of the signed-in team, whatever the address says", async () => {
        const res = await get("?teamId=B");
        expect(res.status).toBe(200);
        expect(await res.json()).toEqual({ headline: "x" });
        expect(authorizeRole).toHaveBeenCalledWith("u", "A", "VIEWER");
        expect(getGrowthPulse).toHaveBeenCalledWith("A", { from: new Date("2026-12-13T18:30:00.000Z"), to: new Date("2026-12-20T18:30:00.000Z") }, NOW);
    });

    it("takes any date of a week", async () => {
        await get("?week=2026-12-23");
        expect(getGrowthPulse).toHaveBeenCalledWith("A", { from: new Date("2026-12-20T18:30:00.000Z"), to: NOW }, NOW);
    });

    it("answers 400 for a date that is not real or has not come yet, without counting", async () => {
        for (const week of ["2026-12-25", "2026-02-30", "last", ""]) {
            const res = await get(`?week=${week}`);
            expect(res.status, week).toBe(400);
            expect((await res.json()).error).toBe("Choose a real date, today or earlier, written like 2026-12-14");
        }
        expect(getGrowthPulse).not.toHaveBeenCalled();
    });

    it("answers 401 when no team is signed in, and refuses someone without a role in it", async () => {
        context.mockResolvedValueOnce({ userId: null, teamId: null });
        expect((await get()).status).toBe(401);
        authorizeRole.mockRejectedValueOnce(new APIError("Forbidden", 403));
        expect((await get()).status).toBe(403);
        expect(getGrowthPulse).not.toHaveBeenCalled();
    });
});
