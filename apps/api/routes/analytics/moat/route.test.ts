import { beforeEach, describe, expect, it, vi } from "vitest";

const { context, flag, metrics } = vi.hoisted(() => ({ context: vi.fn(), flag: vi.fn(), metrics: vi.fn() }));
vi.mock("@/lib/auth", () => ({ getCurrentContext: context }));
vi.mock("@/lib/db", () => ({ prisma: { featureFlag: { findUnique: flag } } }));
vi.mock("@/modules/analytics/moatMetrics", () => ({ getMoatMetrics: metrics }));

import { GET } from "./route";

const get = (query = "") => GET(new Request(`http://localhost/analytics/moat${query}`));

describe("GET /analytics/moat", () => {
    beforeEach(() => {
        vi.clearAllMocks();
        context.mockResolvedValue({ userId: "u", teamId: "A" });
        flag.mockResolvedValue({ isEnabled: true });
        metrics.mockResolvedValue({ months: [], campaigns: [] });
    });

    it("needs a team", async () => {
        context.mockResolvedValue({ userId: null, teamId: null });
        expect((await get()).status).toBe(401);
    });

    it("is not there while the switch is off or unset", async () => {
        for (const row of [null, { isEnabled: false }]) {
            flag.mockResolvedValue(row);
            expect((await get()).status).toBe(404);
        }
        expect(metrics).not.toHaveBeenCalled();
    });

    it("reads the caller's team only, with the months capped", async () => {
        expect((await get("?months=99&teamId=B")).status).toBe(200);
        expect(metrics).toHaveBeenCalledWith("A", 12);
    });
});
