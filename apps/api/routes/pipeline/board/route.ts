import { NextRequest, NextResponse } from "next/server";
import { getCurrentContext } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { parseLimit } from "@/lib/pagination";
import { checkTeamPermission, TeamRole } from "@/lib/permissions";
import { PIPELINE_STAGES, PipelineService } from "@/modules/analytics/service/PipelineService";
import { quietLeads } from "@/modules/lead-stage/leadStageRules";

const PAGE = 100;
const MAX = 20_000; // the most one column returns; the board offers no "Show more" past it

const orNull = (part: string) => (error: unknown) => {
    console.error(`[pipeline:board] ${part}`, error);
    return null;
};

// GET /api/pipeline/board?COLD=200 - the whole Pipeline board in one answer: for each stage its newest leads (100, or
// as many as asked for) and how many there are, the total value, and the Hot leads that went quiet. A part that
// cannot be read is null, so the board still shows the rest.
export async function GET(req: NextRequest) {
    const { userId, teamId } = await getCurrentContext();
    if (!userId || !teamId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

    const { searchParams } = new URL(req.url);
    const column = async (stage: string) => {
        const where = { teamId, pipelineState: stage };
        const [leads, total] = await Promise.all([
            prisma.lead.findMany({
                where,
                take: parseLimit(searchParams.get(stage), PAGE, MAX),
                orderBy: [{ updatedAt: "desc" }, { id: "desc" }], // imported leads share one time
                select: { id: true, fullName: true, company: true, value: true, intentScore: true, pipelineState: true, updatedAt: true },
            }),
            prisma.lead.count({ where }),
        ]);
        return { leads, total };
    };

    const [columns, stats, quiet] = await Promise.all([
        Promise.all(PIPELINE_STAGES.map(async (stage) => [stage, await column(stage).catch(orNull(stage))] as const)),
        PipelineService.getPipelineStats(teamId).catch(orNull("stats")),
        // Members only, as in /lead-stages/quiet.
        checkTeamPermission(userId, teamId, TeamRole.MEMBER).then((may) => (may ? quietLeads(teamId) : [])).catch(orNull("quiet")),
    ]);
    return NextResponse.json({ columns: Object.fromEntries(columns), max: MAX, stats, quiet });
}
