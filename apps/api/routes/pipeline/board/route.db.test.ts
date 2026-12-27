/** The Pipeline board's answer against a real Postgres. It writes rows, so it runs only against a throwaway loopback database (CI's API job). */
import { randomUUID } from "node:crypto";
import { NextRequest } from "next/server";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

const context = vi.hoisted(() => ({ userId: null as string | null, teamId: null as string | null }));
vi.mock("@/lib/auth", () => ({ getCurrentContext: async () => context }));

const target = (() => { try { return new URL(process.env["DATABASE_URL"] ?? ""); } catch { return null; } })();
const disposable = !!target && ["localhost", "127.0.0.1"].includes(target.hostname) && ["/craftmyfunnel_api_ci", "/cmf_mcp_review"].includes(target.pathname);

describe.skipIf(!disposable)("GET /api/pipeline/board", () => {
    const id = randomUUID();
    const [team, other, member, viewer] = ["team", "other", "member", "viewer"].map((name) => `${name}-${id}`) as [string, string, string, string];
    let prisma: typeof import("@/lib/db").prisma;
    const board = async (query = "") => {
        const { GET } = await import("./route");
        const res = await GET(new NextRequest(`http://localhost/pipeline/board${query}`));
        return { status: res.status, body: await res.json() };
    };

    beforeAll(async () => {
        ({ prisma } = await import("@/lib/db"));
        await prisma.user.createMany({ data: [member, viewer].map((u) => ({ id: u, email: `${u}@example.test` })) });
        await prisma.team.createMany({ data: [team, other].map((t) => ({ id: t, name: t })) });
        await prisma.teamMember.createMany({ data: [
            { teamId: team, userId: member, email: `${member}@example.test`, role: "member", status: "active" },
            { teamId: team, userId: viewer, email: `${viewer}@example.test`, role: "viewer", status: "active" },
        ] });
        const old = new Date(Date.now() - 40 * 86_400_000);
        await prisma.lead.createMany({ data: [
            // 130 imported at one moment, then one changed later.
            ...Array.from({ length: 130 }, (_, i) => ({ id: `cold-${String(i).padStart(3, "0")}-${id}`, teamId: team, fullName: `Cold ${i}`, email: `c${i}-${id}@example.test`, phone: "+910000000000", pipelineState: "COLD", updatedAt: old })),
            { id: `cold-new-${id}`, teamId: team, fullName: "Newest", email: `new-${id}@example.test`, pipelineState: "COLD", value: 50 },
            { id: `hot-${id}`, teamId: team, fullName: "Quiet deal", email: `hot-${id}@example.test`, pipelineState: "HOT", value: 200, createdAt: old, pipelineStateChangedAt: old },
            { id: `lost-${id}`, teamId: team, fullName: "Lost", email: `lost-${id}@example.test`, pipelineState: "CLOSED_LOST" },
            { id: `theirs-${id}`, teamId: other, fullName: "Another team's", email: `theirs-${id}@example.test`, pipelineState: "COLD", value: 9_999 },
        ] });
    });
    afterAll(async () => {
        if (!prisma) return;
        await prisma.lead.deleteMany({ where: { teamId: { in: [team, other] } } });
        await prisma.teamMember.deleteMany({ where: { teamId: team } });
        await prisma.team.deleteMany({ where: { id: { in: [team, other] } } });
        await prisma.user.deleteMany({ where: { id: { in: [member, viewer] } } });
        await prisma.$disconnect();
    });

    it("gives each stage its newest leads, how many there are, the value and the quiet deals", async () => {
        Object.assign(context, { userId: member, teamId: team });
        const { status, body } = await board();
        expect(status).toBe(200);
        expect(Object.keys(body.columns)).toEqual(["COLD", "WARM", "HOT", "COORDINATING", "MEETING_CONFIRMED", "COMPLETED"]);
        expect(body.columns.COLD.total).toBe(131);
        expect(body.columns.COLD.leads).toHaveLength(100);
        expect(body.columns.COLD.leads[0].fullName).toBe("Newest");
        expect(body.columns.WARM).toEqual({ leads: [], total: 0 });
        expect(body.max).toBe(20_000);
        expect(body.stats).toEqual({ totalValue: 250 });
        expect(body.quiet).toEqual([{ leadId: `hot-${id}`, quietDays: 40 }]);
        expect(JSON.stringify(body)).not.toContain("Another team's");
    });

    it("sends only what a card shows, not the contact details", async () => {
        Object.assign(context, { userId: member, teamId: team });
        const { body } = await board();
        expect(Object.keys(body.columns.HOT.leads[0]).sort()).toEqual(["company", "fullName", "id", "intentScore", "pipelineState", "updatedAt", "value"]);
    });

    it("gives a longer column when asked, each lead once and in a fixed order", async () => {
        Object.assign(context, { userId: member, teamId: team });
        const ids = async (query: string) => (await board(query)).body.columns.COLD.leads.map((l: { id: string }) => l.id);
        const all = await ids("?COLD=200");
        expect(new Set(all).size).toBe(131);
        expect(await ids("")).toEqual(all.slice(0, 100));
    });

    it("shows a viewer the board without the quiet marks", async () => {
        Object.assign(context, { userId: viewer, teamId: team });
        const { body } = await board();
        expect(body.columns.HOT.total).toBe(1);
        expect(body.quiet).toEqual([]);
    });

    it("refuses someone who is not signed in", async () => {
        Object.assign(context, { userId: null, teamId: null });
        expect((await board()).status).toBe(401);
    });
});
