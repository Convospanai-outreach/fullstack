import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const { db, getCurrentContext, authorizeRole, wakeHeldWork, log } = vi.hoisted(() => ({
    db: { $queryRaw: vi.fn(), $executeRaw: vi.fn(), iCP: { findFirst: vi.fn() } }, getCurrentContext: vi.fn(), authorizeRole: vi.fn(), wakeHeldWork: vi.fn(), log: vi.fn(),
}));
vi.mock("@/lib/db", () => ({ prisma: db }));
vi.mock("@/lib/auth", () => ({ getCurrentContext }));
vi.mock("@/lib/permissions", () => ({ authorizeRole, TeamRole: { MEMBER: "member" } }));
vi.mock("@/modules/lead-check/leadGate", () => ({ wakeHeldWork }));
vi.mock("@/modules/audit/auditService", () => ({ AuditService: { log } }));

import { APIError } from "@/lib/apiResponse";
import { POST } from "./route";

const label = 'Title has no function: "Sr. Manager"';
const post = (body: unknown) => POST(new NextRequest("http://localhost/api/lead-checks/decide", { method: "POST", body: JSON.stringify(body) }));
const answer = async (body: unknown) => (await post(body)).json();

// Which rows change is SQL, proven in leadGate.db.test.ts. These cover the request and what follows a decision.
beforeEach(() => {
    vi.resetAllMocks();
    getCurrentContext.mockResolvedValue({ userId: "u1", teamId: "team-a" });
    db.$executeRaw.mockResolvedValue(1);
    db.$queryRaw.mockResolvedValue([{ leadId: "lead-1", label }, { leadId: "lead-2", label }]);
});

describe("POST /api/lead-checks/decide", () => {
    it("passes a group, remembers it for later leads, and lets its held messages go", async () => {
        await expect(answer({ icpId: "icp-1", label, verdict: "REVIEW", decision: "PASS" })).resolves.toEqual({ changed: 2, remembered: true });
        expect(authorizeRole).toHaveBeenCalledWith("u1", "team-a", "member");
        for (const [sql] of [...db.$executeRaw.mock.calls, ...db.$queryRaw.mock.calls]) expect(sql.values).toEqual(expect.arrayContaining(["team-a", "icp-1", label]));
        expect(wakeHeldWork).toHaveBeenCalledExactlyOnceWith(["lead-1", "lead-2"]);
        expect(log).toHaveBeenCalledExactlyOnceWith("team-a", "u1", "LEAD_CHECK_DECISION", "ICP", "icp-1", { label, decision: "PASS", changed: 2, remembered: true });
    });

    it("lets nothing go on a no or an undo", async () => {
        await answer({ icpId: "icp-1", label, decision: "REJECT" });
        await expect(answer({ icpId: "icp-1", label, decision: null })).resolves.toEqual({ changed: 2, remembered: false });
        expect(wakeHeldWork).not.toHaveBeenCalled();
    });

    it("never remembers a decision on single leads, or on a reason that covers all kinds of leads", async () => {
        await expect(answer({ icpId: "icp-1", label, decision: "PASS", leadIds: ["lead-1"] })).resolves.toMatchObject({ remembered: false });
        await expect(answer({ icpId: "icp-1", label: "Too little known about the lead", decision: "PASS" })).resolves.toMatchObject({ remembered: false });
        await answer({ icpId: "icp-1", label, decision: null, leadIds: ["lead-1"] });
        expect(db.$executeRaw).not.toHaveBeenCalled();
    });

    it("still decides the leads when the audience remembers too many already", async () => {
        db.$executeRaw.mockResolvedValue(0);
        await expect(answer({ icpId: "icp-1", label, decision: "PASS" })).resolves.toEqual({ changed: 2, remembered: false });
    });

    it("writes no audit entry when nothing changed, as for another team's audience", async () => {
        db.$executeRaw.mockResolvedValue(0);
        db.$queryRaw.mockResolvedValue([]);
        await expect(answer({ icpId: "icp-of-team-b", label, decision: "PASS" })).resolves.toEqual({ changed: 0, remembered: false });
        expect(log).not.toHaveBeenCalled();
    });

    it("answers 409 to a different answer for a group that has one, and lets nothing go", async () => {
        db.$executeRaw.mockResolvedValue(0);
        db.iCP.findFirst.mockResolvedValue({ leadDecisions: { [label]: { decision: "REJECT", byId: "u2", at: "2026-12-23T00:00:00Z" } } });
        const res = await post({ icpId: "icp-1", label, decision: "PASS" });
        expect(res.status).toBe(409);
        await expect(res.json()).resolves.toMatchObject({ code: "ALREADY_DECIDED" });
        expect(db.$queryRaw).not.toHaveBeenCalled();
        expect(wakeHeldWork).not.toHaveBeenCalled();
    });

    it.each([
        ["no audience", { label, decision: "PASS" }],
        ["no label", { icpId: "icp-1", decision: "PASS" }],
        ["no decision, which is not the same as an undo", { icpId: "icp-1", label }],
        ["an unknown decision", { icpId: "icp-1", label, decision: "MAYBE" }],
        ["an empty list of leads, which must not mean the whole group", { icpId: "icp-1", label, decision: "PASS", leadIds: [] }],
    ])("answers 400 to %s", async (_what, body) => {
        expect((await post(body)).status).toBe(400);
        expect(db.$queryRaw).not.toHaveBeenCalled();
    });

    it("answers 401 when signed out and 403 to someone who may not decide, and changes nothing", async () => {
        getCurrentContext.mockResolvedValueOnce({});
        expect((await post({ icpId: "icp-1", label, decision: "PASS" })).status).toBe(401);
        authorizeRole.mockRejectedValueOnce(new APIError("Forbidden", 403, "FORBIDDEN"));
        expect((await post({ icpId: "icp-1", label, decision: "PASS" })).status).toBe(403);
        expect(db.$executeRaw).not.toHaveBeenCalled();
        expect(db.$queryRaw).not.toHaveBeenCalled();
    });
});
