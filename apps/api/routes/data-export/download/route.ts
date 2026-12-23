import { NextResponse } from "next/server";
import { exportService } from "@/modules/data-export/service/exportService";
import { getCurrentContext } from "@/lib/auth";
import { APIError, handleAPIError } from "@/lib/apiResponse";
import { prisma } from "@/lib/db";
import { neutralizeCsvFormula } from "@/lib/csvStream";
import { logger } from "@/lib/logger";

const BATCH_SIZE = 1000;
const CSV_COLUMNS = ["id", "fullName", "email", "company", "jobTitle", "status", "intentScore", "createdAt"] as const;

const csvCell = (value: unknown) => {
    const text = neutralizeCsvFormula(value == null ? "" : String(value));
    return /[,"\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
};

// Continues from the last lead's values, not a Prisma cursor: a cursor row deleted between two
// batches makes Prisma return nothing, which would end the file early without an error.
async function* leadBatches(teamId: string, select?: Record<string, true>) {
    let last: { id: string; createdAt: Date } | undefined;
    for (;;) {
        const batch = await prisma.lead.findMany({
            where: {
                teamId,
                ...(last ? { OR: [{ createdAt: { lt: last.createdAt } }, { createdAt: last.createdAt, id: { lt: last.id } }] } : {}),
            },
            orderBy: [{ createdAt: "desc" }, { id: "desc" }],
            take: BATCH_SIZE,
            ...(select ? { select } : {}),
        });
        if (batch.length > 0) yield batch;
        if (batch.length < BATCH_SIZE) return;
        last = batch[batch.length - 1];
    }
}

async function* leadJson(teamId: string) {
    let separator = "[\n";
    for await (const batch of leadBatches(teamId)) {
        yield separator + batch.map((lead) => JSON.stringify(lead, null, 2)).join(",\n");
        separator = ",\n";
    }
    yield separator === "[\n" ? "[]" : "\n]";
}

async function* leadCsv(teamId: string) {
    let prefix = CSV_COLUMNS.join(",") + "\n";
    const select = Object.fromEntries(CSV_COLUMNS.map((column) => [column, true as const]));
    for await (const batch of leadBatches(teamId, select)) {
        yield prefix + batch.map((lead) => CSV_COLUMNS.map((column) => csvCell(lead[column])).join(",")).join("\n");
        prefix = "\n";
    }
}

// The server pipes an `x-stream-body` response through, so only one batch of leads is in memory at a time.
function streamed(chunks: AsyncGenerator<string>, contentType: string, filename: string) {
    const encoder = new TextEncoder();
    const body = new ReadableStream<Uint8Array>({
        async pull(controller) {
            try {
                const { value, done } = await chunks.next();
                if (done) controller.close();
                else controller.enqueue(encoder.encode(value));
            } catch (error) {
                // The 200 is already sent, so failing the stream is the only way to show the file is incomplete.
                logger.error(`[data-export] ${filename} failed mid-stream`, {
                    error: error instanceof Error ? error.message : String(error),
                });
                controller.error(error);
            }
        },
        async cancel() {
            await chunks.return(undefined);
        },
    });
    return new Response(body, {
        headers: {
            "Content-Type": contentType,
            "Content-Disposition": `attachment; filename="${filename}"`,
            "x-stream-body": "1",
        },
    });
}

export async function GET(req: Request) {
    try {
        const { userId, teamId } = await getCurrentContext();
        if (!userId || !teamId) throw new APIError("Unauthorized", 401, "UNAUTHORIZED");

        const { searchParams } = new URL(req.url);
        const type = searchParams.get("type") as "leads" | "campaigns";
        const format = searchParams.get("format") || "csv";

        if (!["leads", "campaigns"].includes(type)) {
            throw new APIError("Invalid export type", 400, "BAD_REQUEST");
        }

        let content = "";
        let contentType = "";
        let filename = `${type}-export-${new Date().toISOString().split('T')[0]}`;

        if (type === "leads") {
            return format === "json"
                ? streamed(leadJson(teamId), "application/json", `${filename}.json`)
                : streamed(leadCsv(teamId), "text/csv", `${filename}.csv`);
        }

        if (format === "json") {
            content = await exportService.generateJson(type, teamId);
            contentType = "application/json";
            filename += ".json";
        } else {
            content = await exportService.generateCsv(type, teamId);
            contentType = "text/csv";
            filename += ".csv";
        }

        return new NextResponse(content, {
            headers: {
                "Content-Type": contentType,
                "Content-Disposition": `attachment; filename="${filename}"`,
            },
        });
    } catch (error: any) {
        return handleAPIError(error);
    }
}
