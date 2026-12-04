// Read-only report: per team, how many Activity rows hold an email address in their meta.
// It counts rows and changes nothing (the query runs in a READ ONLY transaction).
//
// Run: DATABASE_URL=... npx tsx scripts/report-pii-in-activity.ts
//
// Activity has no teamId column. A row's team is found through its campaign: the campaignId column, or
// meta.campaignId where the column is empty. Rows with neither are reported as "(no team)".
import { PrismaClient } from "@prisma/client";

export const COUNT_SQL = `
SELECT COALESCE(c."teamId", '(no team)') AS "teamId",
       a.type AS "type",
       COUNT(*)::int AS "rows"
FROM "Activity" a
LEFT JOIN "Campaign" c ON c.id = COALESCE(a."campaignId", a.meta->>'campaignId')
WHERE a.meta IS NOT NULL
  AND a.meta::text ~* '[^[:space:]@"<>(),:;]+@[^[:space:]@"<>(),:;/]+\\.[[:alpha:]]{2,}'
GROUP BY 1, 2
ORDER BY 3 DESC`;

async function main() {
    if (!process.env["DATABASE_URL"]) throw new Error("Set DATABASE_URL to the database to report on.");
    const prisma = new PrismaClient();
    try {
        const [, rows] = await prisma.$transaction([
            prisma.$executeRawUnsafe("SET TRANSACTION READ ONLY"),
            prisma.$queryRawUnsafe<{ teamId: string; type: string; rows: number }[]>(COUNT_SQL),
        ]);
        if (rows.length === 0) {
            console.log("No Activity rows hold an email address in meta.");
            return;
        }
        console.table(rows);
        console.log(`Total: ${rows.reduce((sum, r) => sum + r.rows, 0)} rows`);
    } finally {
        await prisma.$disconnect();
    }
}

if (process.argv[1]?.endsWith("report-pii-in-activity.ts")) {
    main().catch((error) => {
        console.error(error instanceof Error ? error.message : error);
        process.exit(1);
    });
}
