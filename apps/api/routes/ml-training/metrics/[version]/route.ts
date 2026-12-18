/**
 * API Route: Model Evaluation Metrics
 * 
 * GET /api/ml-training/metrics/:version
 */

import { NextRequest, NextResponse } from "next/server";
import { getCurrentContextFromRequest } from "@/lib/auth";
import { evaluationService } from "@/modules/ml-training/evaluation/EvaluationService";
import { prisma } from "@/lib/db";
import { internalErrorMessage } from "@/lib/internalError";

export async function GET(
    req: NextRequest,
    { params }: { params: Promise<{ version: string }> }
) {
    const { userId, teamId } = await getCurrentContextFromRequest(req);

    if (!userId || !teamId) {
        return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    try {
        const { version } = await params;

        // Find model version
        const modelVersion = await prisma.modelVersion.findUnique({
            where: { version },
            include: { metrics: true, dataset: { select: { teamId: true } } }
        });

        if (!modelVersion || modelVersion.dataset.teamId !== teamId) {
            return NextResponse.json({ error: "Model version not found" }, { status: 404 });
        }

        // Get aggregated metrics
        const metrics = await evaluationService.getModelMetrics(modelVersion.id);
        const isReady = await evaluationService.validateModelReadiness(modelVersion.id);

        return NextResponse.json({
            version: modelVersion.version,
            status: modelVersion.status,
            metrics,
            isReady,
            deployedAt: modelVersion.deployedAt,
            rawMetrics: modelVersion.metrics
        });

    } catch (error: any) {
        console.error("[ML-Training] Metrics fetch failed:", error);
        return NextResponse.json({ error: internalErrorMessage(error) }, { status: 500 });
    }
}
