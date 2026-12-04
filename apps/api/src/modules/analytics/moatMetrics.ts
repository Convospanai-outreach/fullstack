import { prisma } from "@/lib/db";

// Read-only signal metrics for one team. Definitions: docs/product/METRICS.md

const HOUR_MS = 60 * 60 * 1000;
// A sent message's approval moves from APPROVED to EXECUTING to SENT.
const APPROVED_STATUSES = ["APPROVED", "EXECUTING", "SENT"];

const monthOf = (date: Date) => date.toISOString().slice(0, 7);

function percentile(sorted: number[], fraction: number): number | null {
    if (sorted.length === 0) return null;
    const position = (sorted.length - 1) * fraction;
    const lower = sorted[Math.floor(position)]!;
    const upper = sorted[Math.ceil(position)]!;
    return lower + (upper - lower) * (position - Math.floor(position));
}

function summarise(hours: number[]) {
    const sorted = [...hours].sort((a, b) => a - b);
    return { samples: sorted.length, medianHours: percentile(sorted, 0.5), p75Hours: percentile(sorted, 0.75) };
}

export async function getMoatMetrics(teamId: string, months: number, now: Date = new Date()) {
    const since = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - (months - 1), 1));
    const keys = Array.from({ length: months }, (_, i) => monthOf(new Date(Date.UTC(since.getUTCFullYear(), since.getUTCMonth() + i, 1))));

    const [firstSignals, leads, approvals] = await Promise.all([
        // Earliest signal ever, so a lead first signalled before the window is not counted as new.
        prisma.shadowSignal.groupBy({ by: ["leadId"], where: { teamId, leadId: { not: null } }, _min: { createdAt: true } }),
        // Leads created in the window, and older leads whose campaign a signal in the window needs.
        prisma.lead.findMany({
            where: { teamId, OR: [{ createdAt: { gte: since } }, { shadowSignals: { some: { createdAt: { gte: since } } } }] },
            select: { id: true, campaignId: true, createdAt: true },
        }),
        prisma.approvalRequest.findMany({
            where: { teamId, actionType: "MESSAGE_SEND", entityType: "Lead", status: { in: APPROVED_STATUSES }, createdAt: { gte: since }, reviewedAt: { not: null } },
            select: { entityId: true, createdAt: true, reviewedAt: true },
        }),
    ]);

    const signalAt = new Map<string, Date>();
    for (const row of firstSignals) {
        if (row.leadId && row._min.createdAt) signalAt.set(row.leadId, row._min.createdAt);
    }
    const campaignOf = new Map(leads.map((l) => [l.id, l.campaignId]));

    // First approval per lead among those created after the lead's first signal.
    const approvedAt = new Map<string, Date>();
    for (const a of approvals) {
        const leadId = a.entityId.split(":")[0]!;
        const start = signalAt.get(leadId);
        if (!start || !a.reviewedAt || a.createdAt < start) continue;
        const current = approvedAt.get(leadId);
        if (!current || a.reviewedAt < current) approvedAt.set(leadId, a.reviewedAt);
    }

    const waits: { month: string; campaignId: string | null; hours: number }[] = [];
    for (const [leadId, end] of approvedAt) {
        const start = signalAt.get(leadId)!;
        if (start < since) continue;
        waits.push({ month: monthOf(start), campaignId: campaignOf.get(leadId) ?? null, hours: (end.getTime() - start.getTime()) / HOUR_MS });
    }

    const byCampaign = new Map<string, { month: string; campaignId: string | null; hours: number[] }>();
    for (const w of waits) {
        const key = `${w.month}|${w.campaignId}`;
        const group = byCampaign.get(key) ?? { month: w.month, campaignId: w.campaignId, hours: [] };
        group.hours.push(w.hours);
        byCampaign.set(key, group);
    }

    return {
        months: keys.map((month) => {
            const created = leads.filter((l) => l.createdAt >= since && monthOf(l.createdAt) === month);
            const traceable = created.filter((l) => l.campaignId && signalAt.has(l.id)).length;
            return {
                month,
                leads: { created: created.length, traceable, percent: created.length ? (traceable / created.length) * 100 : null },
                followUp: summarise(waits.filter((w) => w.month === month).map((w) => w.hours)),
            };
        }),
        campaigns: [...byCampaign.values()]
            .sort((a, b) => a.month.localeCompare(b.month) || String(a.campaignId).localeCompare(String(b.campaignId)))
            .map(({ month, campaignId, hours }) => ({ month, campaignId, ...summarise(hours) })),
    };
}

export type MoatMetrics = Awaited<ReturnType<typeof getMoatMetrics>>;
