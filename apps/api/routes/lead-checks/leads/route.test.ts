import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const { db, getCurrentContext, authorizeRole } = vi.hoisted(() => ({ db: { $queryRaw: vi.fn() }, getCurrentContext: vi.fn(), authorizeRole: vi.fn() }));
vi.mock("@/lib/db", () => ({ prisma: db }));
vi.mock("@/lib/auth", () => ({ getCurrentContext }));
vi.mock("@/lib/permissions", () => ({ authorizeRole, TeamRole: { MEMBER: "member" } }));

import { APIError } from "@/lib/apiResponse";
import { GET } from "./route";

const label = 'Title has no function: "Sr. Manager"';
const get = (query: Record<string, string>) => GET(new NextRequest(`http://localhost/api/lead-checks/leads?${new URLSearchParams(query)}`));
const lead = { leadId: "lead-1", fullName: "Asha Rao", jobTitle: "Sr. Manager", company: "Acme", location: "Mumbai", stage: "HOT" };

beforeEach(() => {
    vi.resetAllMocks();
    getCurrentContext.mockResolvedValue({ userId: "u1", teamId: "team-a" });
    db.$queryRaw.mockResolvedValue([{ ...lead, total: 240 }]);
});

describe("GET /api/lead-checks/leads", () => {
    it("returns how many leads the group has and the first of them, for the caller's team only", async () => {
        const response = await get({ icpId: "icp-1", verdict: "REVIEW", label });
        expect(response.status).toBe(200);
        await expect(response.json()).resolves.toEqual({ total: 240, leads: [lead] });
        expect(authorizeRole).toHaveBeenCalledWith("u1", "team-a", "member");
        expect(db.$queryRaw.mock.calls[0]![0].values).toEqual(expect.arrayContaining(["team-a", "icp-1", "REVIEW", label]));
    });

    it("returns more leads when asked", async () => {
        await get({ icpId: "icp-1", verdict: "REVIEW", label });
        await get({ icpId: "icp-1", verdict: "REVIEW", label, limit: "200" });
        expect(db.$queryRaw.mock.calls.map(([sql]) => sql.values.at(-1))).toEqual([100, 200]);
    });

    it("answers an empty group with zero", async () => {
        db.$queryRaw.mockResolvedValue([]);
        await expect((await get({ icpId: "icp-1", verdict: "REJECT", label })).json()).resolves.toEqual({ total: 0, leads: [] });
    });

    it.each([{ verdict: "REVIEW", label }, { icpId: "icp-1", label }, { icpId: "icp-1", verdict: "PASS", label }, { icpId: "icp-1", verdict: "REVIEW" }])("answers 400 to %o", async (query) => {
        expect((await get(query as Record<string, string>)).status).toBe(400);
        expect(db.$queryRaw).not.toHaveBeenCalled();
    });

    it("answers 401 when signed out and 403 to someone who may not see leads, and reads nothing", async () => {
        getCurrentContext.mockResolvedValueOnce({});
        expect((await get({ icpId: "icp-1", verdict: "REVIEW", label })).status).toBe(401);
        authorizeRole.mockRejectedValueOnce(new APIError("Forbidden", 403, "FORBIDDEN"));
        expect((await get({ icpId: "icp-1", verdict: "REVIEW", label })).status).toBe(403);
        expect(db.$queryRaw).not.toHaveBeenCalled();
    });
});
