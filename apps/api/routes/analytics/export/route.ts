import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { getCurrentContext } from "@/lib/auth";
import Papa from "papaparse";
import { CSV_FORMULA_PREFIX, streamingCsvResponse } from "@/lib/csvStream";
import { internalErrorMessage } from "@/lib/internalError";

const EXPORT_BATCH_SIZE = 1000;

const COLUMNS = ["Name", "Email", "Company", "Status", "Deal Value", "Won Date", "Campaign", "Created"] as const;

export async function GET(_req: NextRequest) {
    try {
        const { userId, teamId } = await getCurrentContext();
        if (!userId || !teamId) {
            return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
        }

        // Stream in batches so the full lead set is never materialized at once, newest
        // first with id as the tiebreaker. Each batch continues from the last lead's values,
        // not a Prisma cursor: a cursor lead deleted between two batches makes Prisma return
        // nothing, which would end the file early without an error.
        async function* chunks() {
            let last: { id: string; createdAt: Date } | undefined;
            for (;;) {
                const batch = await prisma.lead.findMany({
                    where: {
                        teamId,
                        ...(last ? { OR: [{ createdAt: { lt: last.createdAt } }, { createdAt: last.createdAt, id: { lt: last.id } }] } : {}),
                    },
                    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
                    take: EXPORT_BATCH_SIZE,
                    select: {
                        id: true,
                        fullName: true,
                        email: true,
                        company: true,
                        status: true,
                        value: true,
                        wonAt: true,
                        createdAt: true,
                        campaign: { select: { name: true } },
                    },
                });
                if (batch.length === 0) break;

                const rows = batch.map((l) => ({
                    Name: l.fullName,
                    Email: l.email,
                    Company: l.company,
                    Status: l.status,
                    "Deal Value": l.value || 0,
                    "Won Date": l.wonAt ? l.wonAt.toISOString() : "",
                    Campaign: l.campaign?.name || "N/A",
                    Created: l.createdAt.toISOString(),
                }));
                // header:false - the column header is emitted once by the helper.
                // escapeFormulae gets our regex: Papa's default (`^[...].*$`) misses
                // multi-line cells such as "=1+1\nx".
                yield Papa.unparse(rows, { header: false, columns: COLUMNS as unknown as string[], newline: "\n", escapeFormulae: CSV_FORMULA_PREFIX });

                if (batch.length < EXPORT_BATCH_SIZE) break;
                last = batch[batch.length - 1]!;
            }
        }

        return streamingCsvResponse({
            filename: `analytics_export_${Date.now()}.csv`,
            header: COLUMNS.join(","),
            logLabel: `analytics/export team=${teamId}`,
            chunks,
        });
    } catch (error: any) {
        console.error("Error exporting analytics:", error);
        return NextResponse.json({ error: internalErrorMessage(error) }, { status: 500 });
    }
}
