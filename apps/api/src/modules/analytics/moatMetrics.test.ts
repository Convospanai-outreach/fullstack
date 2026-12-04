import { beforeEach, describe, expect, it, vi } from "vitest";

const { db } = vi.hoisted(() => ({
    db: { shadowSignal: { groupBy: vi.fn() }, lead: { findMany: vi.fn() }, approvalRequest: { findMany: vi.fn() } },
}));
vi.mock("@/lib/db", () => ({ prisma: db }));

import { getMoatMetrics } from "./moatMetrics";

// Definitions: docs/product/METRICS.md
const at = (iso: string) => new Date(iso);
const now = at("2026-03-20T00:00:00Z");

type Row = Record<string, any>;
let signals: Row[], leads: Row[], approvals: Row[];

const lead = (id: string, over: Row = {}) => ({ id, teamId: "A", campaignId: "c1", createdAt: at("2026-03-01T00:00:00Z"), ...over });
const signal = (leadId: string, createdAt: string, teamId = "A") => ({ leadId, teamId, createdAt: at(createdAt) });
const approval = (leadId: string, createdAt: string, reviewedAt: string, over: Row = {}) =>
    ({ teamId: "A", entityId: `${leadId}:EMAIL`, status: "SENT", createdAt: at(createdAt), reviewedAt: at(reviewedAt), ...over });

beforeEach(() => {
    signals = []; leads = []; approvals = [];
    db.shadowSignal.groupBy.mockImplementation(async ({ where }: any) => {
        const first = new Map<string, Date>();
        for (const s of signals.filter((s) => s.teamId === where.teamId)) {
            if (!first.has(s.leadId) || s.createdAt < first.get(s.leadId)!) first.set(s.leadId, s.createdAt);
        }
        return [...first].map(([leadId, createdAt]) => ({ leadId, _min: { createdAt } }));
    });
    db.lead.findMany.mockImplementation(async ({ where }: any) => leads.filter((l) => l.teamId === where.teamId));
    db.approvalRequest.findMany.mockImplementation(async ({ where }: any) =>
        approvals.filter((a) => a.teamId === where.teamId && where.status.in.includes(a.status)));
});

describe("signal metrics", () => {
    it("takes the median and p75 from the first signal to the first approved send", async () => {
        for (const [id, hours] of [["l1", "01"], ["l2", "02"], ["l3", "03"], ["l4", "10"]] as const) {
            leads.push(lead(id));
            signals.push(signal(id, "2026-03-02T00:00:00Z"));
            approvals.push(approval(id, "2026-03-02T00:30:00Z", `2026-03-02T${hours}:00:00Z`));
        }
        // A later signal and a later approval for l1 do not move its start or end.
        signals.push(signal("l1", "2026-03-05T00:00:00Z"));
        approvals.push(approval("l1", "2026-03-06T00:00:00Z", "2026-03-06T01:00:00Z"));

        const result = await getMoatMetrics("A", 3, now);
        const march = result.months.find((m) => m.month === "2026-03")!;

        expect(march.followUp).toEqual({ samples: 4, medianHours: 2.5, p75Hours: 4.75 });
        expect(result.campaigns).toEqual([{ month: "2026-03", campaignId: "c1", samples: 4, medianHours: 2.5, p75Hours: 4.75 }]);
    });

    it("ignores approvals made for review before the signal, and ones never approved", async () => {
        leads.push(lead("l1"), lead("l2"));
        signals.push(signal("l1", "2026-03-02T00:00:00Z"), signal("l2", "2026-03-02T00:00:00Z"));
        approvals.push(approval("l1", "2026-03-01T00:00:00Z", "2026-03-03T00:00:00Z"));
        approvals.push(approval("l2", "2026-03-02T01:00:00Z", "2026-03-02T02:00:00Z", { status: "REJECTED" }));

        const march = (await getMoatMetrics("A", 3, now)).months.find((m) => m.month === "2026-03")!;

        expect(march.followUp).toEqual({ samples: 0, medianHours: null, p75Hours: null });
    });

    it("counts a lead as traceable only with both a signal and a campaign", async () => {
        leads.push(lead("traced"), lead("noCampaign", { campaignId: null }), lead("manual"), lead("manual2"));
        signals.push(signal("traced", "2026-03-02T00:00:00Z"), signal("noCampaign", "2026-03-02T00:00:00Z"));

        const march = (await getMoatMetrics("A", 3, now)).months.find((m) => m.month === "2026-03")!;

        expect(march.leads).toEqual({ created: 4, traceable: 1, percent: 25 });
    });

    it("never reads another team's rows", async () => {
        leads.push(lead("other", { teamId: "B" }));
        signals.push(signal("other", "2026-03-02T00:00:00Z", "B"));
        approvals.push(approval("other", "2026-03-02T01:00:00Z", "2026-03-02T02:00:00Z", { teamId: "B" }));

        const result = await getMoatMetrics("A", 3, now);

        expect(result.months.every((m) => m.leads.created === 0 && m.followUp.samples === 0)).toBe(true);
        for (const query of [db.shadowSignal.groupBy, db.lead.findMany, db.approvalRequest.findMany]) {
            for (const [args] of query.mock.calls) expect(args.where.teamId).toBe("A");
        }
    });

    it("reports no data as empty, not 0", async () => {
        const result = await getMoatMetrics("A", 3, now);

        expect(result.months.map((m) => m.month)).toEqual(["2026-01", "2026-02", "2026-03"]);
        expect(result.months[0]!.leads.percent).toBeNull();
        expect(result.months[0]!.followUp.medianHours).toBeNull();
        expect(result.campaigns).toEqual([]);
    });
});
