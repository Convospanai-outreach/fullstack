// Read-only: prints the signal metrics (docs/product/METRICS.md) per team for the last 3 months.
// Test teams are not marked in the database; leave them out by hand.
//
// Run from apps/api: DATABASE_URL=... npx tsx src/scripts/report-moat-metrics.ts
import { prisma } from "../lib/db";
import { getMoatMetrics } from "../modules/analytics/moatMetrics";

const show = (value: number | null) => (value === null ? "not enough data" : Math.round(value * 10) / 10);

async function main() {
    const teams = await prisma.team.findMany({ select: { id: true, name: true } });
    for (const team of teams) {
        const { months } = await getMoatMetrics(team.id, 3);
        console.log(`\n${team.name} (${team.id})`);
        console.table(months.map((m) => ({
            month: m.month,
            leads: m.leads.created,
            traceablePercent: show(m.leads.percent),
            approvedFollowUps: m.followUp.samples,
            medianHours: show(m.followUp.medianHours),
            p75Hours: show(m.followUp.p75Hours),
        })));
    }
}

main()
    .catch((error) => {
        console.error(error instanceof Error ? error.message : error);
        process.exitCode = 1;
    })
    .finally(() => prisma.$disconnect());
