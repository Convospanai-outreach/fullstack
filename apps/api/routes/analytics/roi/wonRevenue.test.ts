import { beforeEach, describe, expect, it, vi } from "vitest";
import { calculateLeadTransition } from "@/lib/crm/leadStageTransitions";

// Marking a deal won writes status "WON" + pipelineState "CLOSED_WON". The ROI page and the dashboard
// used to look for status "CLOSED_WON", which nothing writes, so won revenue read as zero. These tests
// run each route's real filter against leads shaped by the real transition.

const { mockPrisma } = vi.hoisted(() => ({
    mockPrisma: {
        campaign: { findMany: vi.fn() },
        lead: { count: vi.fn(), aggregate: vi.fn(), findMany: vi.fn() },
        lLMUsageLog: { aggregate: vi.fn(), findMany: vi.fn() },
        meeting: { count: vi.fn() },
        auditLog: { findMany: vi.fn() },
    },
}));

vi.mock("@/lib/auth", () => ({ getCurrentContext: vi.fn(async () => ({ userId: "user-1", teamId: "team-1" })) }));
vi.mock("@/lib/db", () => ({ prisma: mockPrisma }));

import { GET as getRoi } from "./route";
import { GET as getDashboard } from "../../dashboard/route";

// The parts of a Prisma `where` these routes use.
function matches(row: any, where: any): boolean {
    return Object.entries(where).every(([key, cond]: [string, any]) => {
        if (key === "AND") return cond.every((c: any) => matches(row, c));
        if (key === "OR") return cond.some((c: any) => matches(row, c));
        if (cond?.in) return cond.in.includes(row[key]);
        if (cond?.gte) return row[key] != null && row[key] >= cond.gte;
        return row[key] === cond;
    });
}

const now = new Date();
const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
const longAgo = new Date(now.getFullYear() - 2, 0, 15);
const lead = (over: object) => ({ teamId: "team-1", status: "NEW", pipelineState: "COLD", value: 0, wonAt: null, updatedAt: today, ...over });

const leads = [
    lead({ value: 1000, ...calculateLeadTransition({ id: "won" }, "WON", today) }),
    lead({ value: 20, status: "CLOSED_WON", wonAt: today }), // older spelling
    lead({ value: 300, ...calculateLeadTransition({ id: "old" }, "WON", longAgo) }), // all-time only
    lead({ value: 5000, ...calculateLeadTransition({ id: "lost" }, "LOST", today) }),
    lead({ value: 7000, pipelineState: "HOT" }),
    lead({ value: 9000, teamId: "team-2", ...calculateLeadTransition({ id: "other" }, "WON", today) }),
    lead({ value: 4, status: "WON" }), // no wonAt, edited today: all-time only
];

describe("won revenue", () => {
    beforeEach(() => {
        const find = ({ where }: any) => leads.filter((l) => matches(l, where));
        mockPrisma.lead.count.mockImplementation(async (args: any) => find(args).length);
        mockPrisma.lead.aggregate.mockImplementation(async (args: any) => ({ _sum: { value: find(args).reduce((sum, l) => sum + l.value, 0) } }));
        mockPrisma.lead.findMany.mockImplementation(async (args: any) => find(args));
        mockPrisma.lLMUsageLog.aggregate.mockResolvedValue({ _sum: { cost: 0 }, _min: { createdAt: null } });
        mockPrisma.meeting.count.mockResolvedValue(0);
        for (const model of [mockPrisma.campaign, mockPrisma.lLMUsageLog, mockPrisma.auditLog]) model.findMany.mockResolvedValue([]);
    });

    it("counts deals marked won on the ROI page, all-time and in the monthly history", async () => {
        const body = await (await getRoi(new Request("http://localhost/api/analytics/roi"))).json();

        expect(body.funnel.wins).toBe(4);
        expect(body.undatedWins).toBe(1);
        expect(body.financials.revenue).toBe(1324);
        expect(body.history.reduce((sum: number, m: { revenue: number }) => sum + m.revenue, 0)).toBe(1020);
    });

    it("counts deals marked won in the dashboard's 30-day revenue series", async () => {
        const body = await (await getDashboard()).json();

        expect(body.revenueSeries.reduce((sum: number, d: { value: number }) => sum + d.value, 0)).toBe(1020);
    });
});
