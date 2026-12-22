import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const { db, getCurrentContext, authorizeRole } = vi.hoisted(() => ({
    db: { $queryRaw: vi.fn(), iCP: { findMany: vi.fn() }, organizationPolicy: { findUnique: vi.fn() }, user: { findMany: vi.fn() } },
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
const groups = [{ icpId: "icp-1", audience: "Hospitals", verdict: "REVIEW", label: 'Title has no function: "Sr. Manager"', count: 3, engaged: 1 }];
const titled = { buyerTitles: ["Facility Head"] };
const answer = (decision: string, byId: string) => ({ decision, byId, at: "2026-12-21T10:00:00.000Z" });
const decidedRow = (over: Record<string, unknown> = {}) => ({ icpId: "icp-1", label: 'Wrong title: "CFO"', decision: "PASS", byId: "u1", count: 4, ...over });

/** The report's queries in order: verdicts, reasons, sample, groups, decided. */
const queries = (decided: unknown[] = []) => {
    db.$queryRaw.mockReset();
    for (const rows of [verdicts, reasons, sample, groups, decided]) db.$queryRaw.mockResolvedValueOnce(rows);
};

beforeEach(() => {
    vi.resetAllMocks();
    getCurrentContext.mockResolvedValue({ userId: "u1", teamId: "team-a" });
    db.iCP.findMany.mockResolvedValue([{ id: "icp-1", name: "Hospitals", criteria: titled, leadDecisions: {} }]);
    db.organizationPolicy.findUnique.mockResolvedValue(null);
    db.user.findMany.mockResolvedValue([{ id: "u1", name: "Asha", email: "asha@example.com" }, { id: "u2", name: null, email: "ravi@example.com" }]);
    queries();
});

describe("GET /api/lead-checks", () => {
    it("returns counts by verdict and by reason, a sample, and the groups to decide", async () => {
        const response = await get();
        expect(response.status).toBe(200);
        await expect(response.json()).resolves.toEqual({ gateOn: false, audiences: [{ id: "icp-1", name: "Hospitals" }], verdicts, reasons, sample, groups, decided: [], notReady: [] });
        expect(authorizeRole).toHaveBeenCalledWith("u1", "team-a", "member");
    });

    it("limits every query to the caller's team", async () => {
        await get();
        expect(db.$queryRaw).toHaveBeenCalledTimes(5);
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

    it.each([["", 100], ["?limit=300", 300], ["?limit=1", 100], ["?limit=abc", 100], ["?limit=9999999", 5000]])("lists the first groups, more when asked: %s", async (query, most) => {
        await get(query);
        expect(db.$queryRaw.mock.calls[3]![0].values.at(-1)).toBe(most);
    });

    it("says whether the team's switch is on", async () => {
        db.organizationPolicy.findUnique.mockResolvedValue({ requiresLeadCheck: true });
        await expect((await get()).json()).resolves.toMatchObject({ gateOn: true });
        expect(db.organizationPolicy.findUnique).toHaveBeenCalledWith({ where: { organizationId: "team-a" }, select: { requiresLeadCheck: true } });
    });

    it("lists what people decided, with who and whether it stands for later leads", async () => {
        db.iCP.findMany.mockResolvedValue([{ id: "icp-1", name: "Hospitals", criteria: titled, leadDecisions: { 'Wrong title: "CFO"': answer("PASS", "u1") } }]);
        queries([decidedRow(), decidedRow({ label: "No job title", byId: "u2", count: 1 }), decidedRow({ decision: "REJECT", byId: "gone", count: 2 })]);
        const { decided } = await (await get()).json();
        const audience = { icpId: "icp-1", audience: "Hospitals" };
        expect(decided).toEqual([
            { ...audience, label: 'Wrong title: "CFO"', decision: "PASS", by: "Asha", count: 4, remembered: true },
            { ...audience, label: "No job title", decision: "PASS", by: "ravi@example.com", count: 1, remembered: false },
            // The same label, but these leads were decided the other way: only the yes is remembered.
            { ...audience, label: 'Wrong title: "CFO"', decision: "REJECT", by: null, count: 2, remembered: false },
        ]);
    });

    it("lists a remembered decision that has no leads yet, so it can be undone", async () => {
        db.iCP.findMany.mockResolvedValue([{ id: "icp-1", name: "Hospitals", criteria: titled, leadDecisions: { 'Wrong place: "Berlin"': answer("REJECT", "u2") } }]);
        await expect((await get()).json()).resolves.toMatchObject({
            decided: [{ icpId: "icp-1", audience: "Hospitals", label: 'Wrong place: "Berlin"', decision: "REJECT", by: "ravi@example.com", count: 0, remembered: true }],
        });
    });

    it("names the audiences without a job title, and only the chosen audience when one is chosen", async () => {
        db.iCP.findMany.mockResolvedValue([
            { id: "icp-1", name: "Hospitals", criteria: titled, leadDecisions: {} },
            { id: "icp-2", name: "Agencies", criteria: { industries: ["Marketing"] }, leadDecisions: { 'Wrong place: "Berlin"': answer("REJECT", "u2") } },
        ]);
        await expect((await get()).json()).resolves.toMatchObject({ notReady: [{ icpId: "icp-2", audience: "Agencies" }] });
        queries();
        const one = await (await get("?icpId=icp-1")).json();
        expect(one).toMatchObject({ notReady: [], decided: [] });
        expect(one.audiences).toHaveLength(2);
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
