import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { context, authorizeRole, getChannelReport } = vi.hoisted(() => ({ context: vi.fn(), authorizeRole: vi.fn(), getChannelReport: vi.fn() }));
vi.mock("@/lib/auth", () => ({ getCurrentContext: context }));
vi.mock("@/lib/permissions", () => ({ authorizeRole, TeamRole: { VIEWER: "VIEWER" } }));
vi.mock("@/modules/growth/channelReport", () => ({ getChannelReport }));

import { GET } from "./route";
import { APIError } from "@/lib/apiResponse";

const NOW = new Date("2026-12-24T08:45:00.000Z");
const get = (query = "") => GET(new Request(`http://localhost/analytics/channels${query}`));

describe("GET /analytics/channels", () => {
    beforeEach(() => {
        vi.clearAllMocks();
        vi.useFakeTimers({ now: NOW, toFake: ["Date"] });
        context.mockResolvedValue({ userId: "u", teamId: "A" });
        authorizeRole.mockResolvedValue(undefined);
        getChannelReport.mockResolvedValue({ channels: [] });
    });
    afterEach(() => { vi.useRealTimers(); });

    it("reads the signed-in team only, whatever the address says", async () => {
        const res = await get("?from=2026-12-01T00:00:00.000Z&to=2026-12-08T00:00:00.000Z&teamId=B");
        expect(res.status).toBe(200);
        expect(authorizeRole).toHaveBeenCalledWith("u", "A", "VIEWER");
        expect(getChannelReport).toHaveBeenCalledTimes(1);
        expect(getChannelReport).toHaveBeenCalledWith("A", { from: new Date("2026-12-01T00:00:00.000Z"), to: new Date("2026-12-08T00:00:00.000Z") }, NOW);
    });

    it("runs to now when only a start is given", async () => {
        await get("?from=2026-12-20T18:30:00.000Z");
        expect(getChannelReport).toHaveBeenCalledWith("A", { from: new Date("2026-12-20T18:30:00.000Z"), to: NOW }, NOW);
    });

    it("answers 400 for more than 90 days or a range that makes no sense, without counting", async () => {
        const tooLong = await get("?from=2026-09-01T00:00:00.000Z&to=2026-12-08T00:00:00.000Z");
        expect(tooLong.status).toBe(400);
        expect((await tooLong.json()).error).toBe("The report covers at most 90 days");
        expect((await get("?from=2026-12-08T00:00:00.000Z&to=2026-12-01T00:00:00.000Z")).status).toBe(400);
        expect((await get("?from=yesterday")).status).toBe(400);
        expect(getChannelReport).not.toHaveBeenCalled();
    });

    it("answers 401 when no team is signed in, and refuses someone without a role in it", async () => {
        context.mockResolvedValueOnce({ userId: null, teamId: null });
        expect((await get()).status).toBe(401);
        authorizeRole.mockRejectedValueOnce(new APIError("Forbidden", 403));
        expect((await get()).status).toBe(403);
        expect(getChannelReport).not.toHaveBeenCalled();
    });
});
