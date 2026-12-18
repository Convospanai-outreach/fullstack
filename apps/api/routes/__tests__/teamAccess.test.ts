import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const { db } = vi.hoisted(() => ({
    db: {
        campaign: { findUnique: vi.fn(), findFirst: vi.fn() },
        agent: { findFirst: vi.fn() },
        schedule: { updateMany: vi.fn(), findUniqueOrThrow: vi.fn() },
        teamMember: { findFirst: vi.fn() },
        modelVersion: { findUnique: vi.fn() },
    },
}));

vi.mock("@/lib/db", () => ({ prisma: db }));
vi.mock("@/lib/auth", () => ({
    getCurrentContext: vi.fn(async () => ({ userId: "u1", teamId: "team-a" })),
    getCurrentContextFromRequest: vi.fn(async () => ({ userId: "u1", teamId: "team-a" })),
}));
vi.mock("@/lib/permissions", () => ({ forbiddenUnlessRole: vi.fn(async () => null), TeamRole: { MEMBER: "member" } }));
vi.mock("@/modules/analytics/service/analyticsService", () => ({ analyticsService: { getCampaignStats: vi.fn(async () => ({})) } }));
vi.mock("@/modules/audit/auditService", () => ({ AuditService: { getResourceActivity: vi.fn(async () => []) } }));
vi.mock("@/modules/monitoring/service/MonitoringService", () => ({
    monitoringService: { checkHealth: vi.fn(async () => ({ status: "healthy", checks: { database: { ok: true, latencyMs: 1 } } })) },
}));
vi.mock("@/modules/scoring", () => ({ caseStudyService: { listCaseStudies: vi.fn(async () => []) } }));
vi.mock("@/modules/ml-training/evaluation/EvaluationService", () => ({
    evaluationService: { getModelMetrics: vi.fn(async () => ({})), validateModelReadiness: vi.fn(async () => true) },
}));

import { GET as stats } from "../analytics/campaigns/[id]/route";
import { GET as activity } from "../campaigns/[id]/activity/route";
import { PATCH as patchSchedule } from "../schedules/[id]/route";
import { GET as health } from "../monitoring/health/route";
import { GET as caseStudies } from "../scoring/case-studies/route";
import { GET as metrics } from "../ml-training/metrics/[version]/route";

const get = () => new NextRequest("http://localhost/x");
const patch = (body: unknown) => new NextRequest("http://localhost/x", { method: "PATCH", body: JSON.stringify(body) });
const ctx = { params: Promise.resolve({ id: "c1" }) };

// A membership row as Prisma would match it: a query that asks for active members skips a removed one.
const memberWith = (status: string) =>
    db.teamMember.findFirst.mockImplementation(async ({ where }: any) =>
        where.status && where.status !== status ? null : { teamId: "team-a", role: "admin", status });

beforeEach(() => {
    vi.clearAllMocks();
    db.campaign.findUnique.mockResolvedValue({ teamId: "team-a", ownerId: "u1" });
    db.schedule.updateMany.mockResolvedValue({ count: 1 });
    db.schedule.findUniqueOrThrow.mockResolvedValue({ id: "s1" });
});

describe("a removed team member", () => {
    beforeEach(() => { memberWith("inactive"); });

    it.each([["campaign stats", stats], ["campaign activity", activity]])("cannot read %s, even of a campaign they own", async (_name, handler) => {
        expect((await handler(get(), ctx)).status).toBe(403);
    });

    it("cannot read system health", async () => {
        expect((await health(get())).status).toBe(403);
    });

    it("gets no team for case studies", async () => {
        expect((await caseStudies(get())).status).toBe(400);
    });
});

describe("an active team member", () => {
    beforeEach(() => { memberWith("active"); });

    it.each([["campaign stats", stats], ["campaign activity", activity]])("reads %s", async (_name, handler) => {
        expect((await handler(get(), ctx)).status).toBe(200);
    });

    it.each(["campaignId", "agentId"])("cannot point a schedule at another team's %s", async (field) => {
        db.campaign.findFirst.mockResolvedValue(null);
        db.agent.findFirst.mockResolvedValue(null);
        expect((await patchSchedule(patch({ [field]: "other" }), ctx)).status).toBe(404);
        expect(db.schedule.updateMany).not.toHaveBeenCalled();
    });

    it("cannot smuggle an update operation in as an id", async () => {
        expect((await patchSchedule(patch({ agentId: { set: "other" } }), ctx)).status).toBe(400);
        expect(db.schedule.updateMany).not.toHaveBeenCalled();
    });

    it("can point a schedule at their own campaign, or at none", async () => {
        db.campaign.findFirst.mockResolvedValue({ id: "c1" });
        expect((await patchSchedule(patch({ campaignId: "c1", agentId: null }), ctx)).status).toBe(200);
    });

    it.each([["team-a", 200], ["team-b", 404], [null, 404]])("sees model metrics for a dataset of %s: %i", async (teamId, status) => {
        db.modelVersion.findUnique.mockResolvedValue({ id: "m1", version: "v1", metrics: [], dataset: { teamId } });
        expect((await metrics(get(), { params: Promise.resolve({ version: "v1" }) })).status).toBe(status);
    });
});
