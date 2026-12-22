import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const { db, getCurrentContext, authorizeRole } = vi.hoisted(() => ({
    db: { $queryRaw: vi.fn(), iCP: { findMany: vi.fn() } },
    getCurrentContext: vi.fn(),
    authorizeRole: vi.fn(),
}));
vi.mock("@/lib/db", () => ({ prisma: db }));
vi.mock("@/lib/auth", () => ({ getCurrentContext }));
vi.mock("@/lib/permissions", () => ({ authorizeRole, TeamRole: { MEMBER: "member" } }));
vi.mock("@/lib/ai/jev", () => ({ NOUL_YES: 0.7, judgeLeadFit: vi.fn() }));

import { APIError } from "@/lib/apiResponse";
import { GET } from "./route";

const get = (query = "") => GET(new NextRequest(`http://localhost/api/lead-checks${query}`));
const verdicts = [{ verdict: "REJECT", count: 5 }, { verdict: "PASS", count: 2 }, { verdict: "NOT_CHECKED", count: 1 }];
const reasons = [{ verdict: "REJECT", label: 'Wrong title: "Engineer"', count: 5 }, { verdict: "PASS", label: "Fits the audience", count: 2 }];
const sample = [{ id: "k1", jobTitle: "Facility Head", company: "Acme", location: "Mumbai", verdict: "PASS", label: "Fits the audience" }];

beforeEach(() => {
    vi.resetAllMocks();
    getCurrentContext.mockResolvedValue({ userId: "u1", teamId: "team-a" });
    db.iCP.findMany.mockResolvedValue([{ id: "icp-1", name: "Hospitals" }]);
    db.$queryRaw.mockResolvedValueOnce(verdicts).mockResolvedValueOnce(reasons).mockResolvedValueOnce(sample);
});

describe("GET /api/lead-checks", () => {
    it("returns counts by verdict, counts by reason, and a sample of the team's leads", async () => {
        const response = await get();
        expect(response.status).toBe(200);
        await expect(response.json()).resolves.toEqual({ audiences: [{ id: "icp-1", name: "Hospitals" }], verdicts, reasons, sample });
        expect(authorizeRole).toHaveBeenCalledWith("u1", "team-a", "member");
    });

    it("limits every query to the caller's team", async () => {
        await get();
        expect(db.$queryRaw).toHaveBeenCalledTimes(3);
        for (const [sql] of db.$queryRaw.mock.calls) {
            expect(sql.sql).toContain('l."teamId" = ?');
            expect(sql.values).toContain("team-a");
        }
        expect(db.iCP.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { teamId: "team-a", campaigns: { some: {} } } }));
    });

    it("limits every count and the sample to one audience when asked", async () => {
        await get("?icpId=icp-1");
        for (const [sql] of db.$queryRaw.mock.calls) {
            expect(sql.sql).toContain('i."id" = ?');
            expect(sql.values).toEqual(expect.arrayContaining(["team-a", "icp-1"]));
        }
    });

    it("answers 401 when signed out and 403 to someone who may not see leads, and reads nothing", async () => {
        getCurrentContext.mockResolvedValueOnce({});
        expect((await get()).status).toBe(401);
        authorizeRole.mockRejectedValueOnce(new APIError("Forbidden", 403, "FORBIDDEN"));
        expect((await get()).status).toBe(403);
        expect(db.$queryRaw).not.toHaveBeenCalled();
        expect(db.iCP.findMany).not.toHaveBeenCalled();
    });
});
