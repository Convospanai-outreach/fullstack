import { prisma } from "@/lib/db";
import { rescoreIcpLeads } from "@/modules/icp-builder/service/icpFit";

/**
 * One-off: re-scores every lead in a campaign that has an ICP, by the shared rules
 * (packages/db/icpFit.ts). Scores stored before them gave full points for anything the
 * ICP's saved shape didn't match, so most of them read 100. Safe to run again.
 */
async function main() {
    const icps = await prisma.iCP.findMany({ where: { campaigns: { some: {} } }, select: { id: true, teamId: true } });
    let total = 0;
    for (const icp of icps) {
        const scored = await rescoreIcpLeads(icp.teamId, icp.id);
        total += scored;
        console.log(`ICP ${icp.id}: ${scored} leads re-scored`);
    }
    console.log(`Done: ${total} leads across ${icps.length} ICPs.`);
}

main()
    .catch((error) => {
        console.error(error);
        process.exitCode = 1;
    })
    .finally(() => prisma.$disconnect());
