/**
 * Score Explanation API
 * 
 * GET /api/scoring/explain/[leadId] - Get full score explanation
 * Returns human-readable summary, factor breakdown, case study match, and data quality.
 */

import { NextRequest, NextResponse } from "next/server";
import { getCurrentContextFromRequest } from "@/lib/auth";
import { usesStageRules } from "@/modules/lead-stage/leadStage";
import { stageReason } from "@/modules/lead-stage/leadStageRules";
import { leadScoringService, caseStudyService } from "@/modules/scoring";
import { prisma } from "@/lib/db";
import { logger } from "@/lib/logger";
import { internalErrorMessage } from "@/lib/internalError";

export async function GET(
    req: NextRequest,
    { params }: { params: Promise<{ leadId: string }> }
) {
    try {
        const { leadId } = await params;
        const { userId, teamId } = await getCurrentContextFromRequest(req);
        if (!userId || !teamId) {
            return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
        }

        if (!leadId) {
            return NextResponse.json(
                { error: "leadId is required" },
                { status: 400 }
            );
        }

        // Fetch lead with scoring data
        const lead = await prisma.lead.findUnique({
            where: { id: leadId, teamId },
            select: {
                id: true,
                fullName: true,
                company: true,
                jobTitle: true,
                teamId: true,
                pipelineState: true,
                intentScore: true,
                leadScore: true,
                lastScoredAt: true,
                clusterLabel: true,
                churnRisk: true,
                optimalSendHour: true
            }
        });

        if (!lead) {
            return NextResponse.json({ error: "Lead not found" }, { status: 404 });
        }

        // Generate score explanation
        const [explanation, stage, rulesOn] = await Promise.all([
            leadScoringService.explainLead(leadId, teamId),
            stageReason(leadId, lead.pipelineState),
            usesStageRules(teamId)
        ]);

        // Try to find matching case study if team exists
        let caseStudyMatch = null;
        if (lead.teamId && lead.company) {
            try {
                const relevantCaseStudies = await caseStudyService.retrieveRelevantCaseStudies(
                    `${lead.company} ${lead.jobTitle || ''} ${lead.fullName || ''}`,
                    lead.teamId,
                    1
                );

                if (relevantCaseStudies.length > 0) {
                    const match = relevantCaseStudies[0];
                    if (match) {
                        caseStudyMatch = {
                            id: match.id,
                            title: match.title,
                            similarity: match.similarity,
                            relevantMetric: Object.entries(match.metrics)
                                .map(([k, v]) => `${k}: ${v}`)
                                .join(', ') || 'Similar profile in database'
                        };
                    }
                }
            } catch (err) {
                // Case study lookup is optional
                logger.info("[Explain] Case study lookup skipped", { error: err instanceof Error ? err.message : String(err) });
            }
        }

        // Build complete explanation response
        const response = {
            ...explanation,
            // Without the stage rules a company signal writes intentScore only.
            points: rulesOn ? lead.leadScore : Math.round((lead.intentScore ?? 0) * 100),
            stage,
            caseStudyMatch,
            predictiveInsights: {
                clusterLabel: lead.clusterLabel,
                churnRisk: lead.churnRisk,
                optimalSendHour: lead.optimalSendHour
            },
            leadContext: {
                fullName: lead.fullName,
                company: lead.company,
                jobTitle: lead.jobTitle
            },
            cachedScore: lead.intentScore,
            lastScoredAt: lead.lastScoredAt
        };

        return NextResponse.json({
            success: true,
            data: response
        });
    } catch (error: any) {
        console.error("[API] Explain Score Error:", error);
        return NextResponse.json(
            { error: internalErrorMessage(error, "Failed to explain score") },
            { status: 500 }
        );
    }
}
