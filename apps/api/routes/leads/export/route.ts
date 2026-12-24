import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { getCurrentContext } from "@/lib/auth";
import { authorizeRole, TeamRole } from "@/lib/permissions";
import { neutralizeCsvFormula, streamingCsvResponse } from "@/lib/csvStream";
import { internalErrorMessage } from "@/lib/internalError";

const EXPORT_BATCH_SIZE = 1000;

export async function GET(req: Request) {
    try {
        const { teamId, userId } = await getCurrentContext();
        if (!teamId || !userId) {
            return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
        }
        await authorizeRole(userId, teamId, TeamRole.MEMBER);

        // No `ids` means every lead. An empty `ids` is an empty selection, never "everything".
        const ids = new URL(req.url).searchParams.get("ids")?.split(",").filter(Boolean);

        const clean = (text: string | null) => text ? `"${neutralizeCsvFormula(text).replace(/"/g, '""')}"` : "";

        // Stream in batches so the whole lead table is never held in memory at once, newest
        // first with id as the tiebreaker. Each batch continues from the last lead's values,
        // not a Prisma cursor: a cursor lead deleted between two batches makes Prisma return
        // nothing, which would end the file early without an error.
        async function* chunks() {
            let last: { id: string; createdAt: Date } | undefined;
            for (;;) {
                const batch = await prisma.lead.findMany({
                    where: {
                        teamId,
                        ...(ids ? { id: { in: ids } } : {}),
                        ...(last ? { OR: [{ createdAt: { lt: last.createdAt } }, { createdAt: last.createdAt, id: { lt: last.id } }] } : {}),
                    },
                    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
                    take: EXPORT_BATCH_SIZE,
                    select: {
                        id: true,
                        fullName: true,
                        company: true,
                        jobTitle: true,
                        location: true,
                        email: true,
                        linkedIn: true,
                        status: true,
                        createdAt: true,
                    },
                });
                if (batch.length === 0) break;

                yield batch.map((lead) => [
                    clean(lead.id),
                    clean(lead.fullName),
                    clean(lead.company),
                    clean(lead.jobTitle),
                    clean(lead.location),
                    clean(lead.email),
                    clean(lead.linkedIn),
                    clean(lead.status),
                    clean(lead.createdAt.toISOString()),
                ].join(",")).join("\n");

                if (batch.length < EXPORT_BATCH_SIZE) break;
                last = batch[batch.length - 1]!;
            }
        }

        return streamingCsvResponse({
            filename: `leads-export-${new Date().toISOString().split("T")[0]}.csv`,
            header: "ID,Full Name,Company,Job Title,Location,Email,LinkedIn,Status,Created At",
            logLabel: `leads/export team=${teamId}`,
            chunks,
        });
    } catch (error: any) {
        // A statusCode below 500 marks an error thrown on purpose, with a message meant for the caller.
        const status = error?.statusCode || 500;
        return NextResponse.json({ error: status < 500 ? error.message : internalErrorMessage(error) }, { status });
    }
}
