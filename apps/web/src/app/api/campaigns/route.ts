import { NextResponse } from "next/server";
import { getCurrentContext } from "@/lib/auth";
import { createCampaignSchema } from "@/lib/validation/schemas";
import { mailboxSendingHold } from "@/lib/email/mailboxReputationHold";
import { authorizeRole, TeamRole } from "@/lib/permissions";
import { withCompletedLeads } from "@/lib/campaigns/completedLeads";
import { refitTurnedDown, saveIcpFit } from "@/lib/icpScoring";
import { internalErrorMessage } from "@/lib/internalError";
import { applyStrategyInput, parseStrategyInput } from "@/lib/campaigns/strategies";

export const dynamic = "force-dynamic";

const DRAFT_GENERATION_MODES = ["REALTIME", "BATCH"];

export async function GET(req: Request) {
    try {
        const { userId, teamId } = await getCurrentContext();
        if (!userId || !teamId) {
            return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
        }

        await authorizeRole(userId, teamId, TeamRole.VIEWER);
        const { prisma } = await import("@/lib/db");

        const { searchParams } = new URL(req.url);
        const status = searchParams.get("status") || undefined;
        const search = searchParams.get("search") || undefined;

        const where: any = { teamId };
        if (status) where.status = status;
        if (search) {
            where.OR = [
                { name: { contains: search, mode: "insensitive" } },
                { description: { contains: search, mode: "insensitive" } },
            ];
        }

        const campaigns = await prisma.campaign.findMany({
            where,
            orderBy: { createdAt: "desc" },
            include: {
                _count: { select: { leadList: true } },
            },
        });

        return NextResponse.json(await withCompletedLeads(teamId, campaigns));
    } catch (error: any) {
        console.error("GET /api/campaigns error:", error);
        return NextResponse.json({ error: internalErrorMessage(error, "Internal Server Error") }, { status: 500 });
    }
}

export async function POST(req: Request) {
    try {
        const { userId, teamId } = await getCurrentContext();
        if (!userId || !teamId) {
            return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
        }

        await authorizeRole(userId, teamId, TeamRole.MEMBER);
        const { prisma } = await import("@/lib/db");

        const body = await req.json();

        // Validate input if valid schema
        const validation = createCampaignSchema.safeParse(body);
        const name = validation.success ? validation.data.name : body.name || "Untitled Campaign";
        const description = validation.success ? validation.data.description : body.description || null;
        const targetCount = typeof body.targetCount === "number" ? body.targetCount : 0;
        const leads = body.leads;
        const sourcePipelineStage = typeof body.sourcePipelineStage === "string" ? body.sourcePipelineStage : undefined;

        // A saved ICP is a prerequisite for creating a campaign - it's the audience
        // context AI drafting (email-worker, batch drafts) needs at send time.
        const icpId = typeof body.icpId === "string" ? body.icpId : undefined;
        if (!icpId) {
            return NextResponse.json({ error: "icpId is required - save an ICP before creating a campaign" }, { status: 400 });
        }
        // Optional; the column defaults to REALTIME. BATCH uses the cheaper Anthropic Message Batches path.
        const draftGenerationMode = body.draftGenerationMode;
        if (draftGenerationMode !== undefined && !DRAFT_GENERATION_MODES.includes(draftGenerationMode)) {
            return NextResponse.json({ error: "draftGenerationMode must be REALTIME or BATCH" }, { status: 400 });
        }
        const strategyInput = parseStrategyInput(body);
        if (!strategyInput.ok) {
            return NextResponse.json({ error: strategyInput.error }, { status: 400 });
        }
        const senderMailboxId = typeof body.senderMailboxId === "string" ? body.senderMailboxId : undefined;
        if (senderMailboxId) {
            const sender = await prisma.connectedMailbox.findFirst({ where: { id: senderMailboxId, teamId, status: "CONNECTED" }, select: { metadata: true } });
            if (!sender || mailboxSendingHold(sender.metadata)) {
                return NextResponse.json({ error: "Choose a connected mailbox without a sending hold" }, { status: 409 });
            }
        }
        const strategy = applyStrategyInput(null, strategyInput.value);
        const aiConfig = senderMailboxId ? { ...(strategy ?? {}), senderMailboxId } : strategy;
        const icp = await prisma.iCP.findFirst({ where: { id: icpId, teamId } });
        if (!icp) {
            return NextResponse.json({ error: "ICP not found for this team" }, { status: 400 });
        }

        // The id is chosen here so the leads can point at the campaign inside the same transaction.
        const campaignId = crypto.randomUUID();
        const createCampaign = prisma.campaign.create({
            data: {
                id: campaignId,
                teamId,
                ownerId: userId,
                name,
                description,
                targetCount,
                status: "draft",
                sourcePipelineStage,
                icpId,
                ...(draftGenerationMode ? { draftGenerationMode } : {}),
                ...(aiConfig ? { aiConfig } : {}),
            },
        });

        // Attach leads if provided, scoring each against the campaign's ICP as it's attached. One
        // transaction: a failed write leaves no campaign behind for a retry to duplicate.
        const attachedLeads = Array.isArray(leads) && leads.length > 0
            ? await prisma.lead.findMany({
                where: { id: { in: leads }, teamId },
                select: { id: true, jobTitle: true, location: true, domain: true, enrichedData: true },
            })
            : [];
        const [campaign, , ...written] = await prisma.$transaction([
            createCampaign,
            ...(attachedLeads.length
                ? [
                    prisma.lead.updateMany({ where: { id: { in: attachedLeads.map((l) => l.id) }, teamId }, data: { campaignId } }),
                    ...attachedLeads.map((lead) => saveIcpFit(prisma, icp.id, icp.criteria, lead)),
                ]
                : []),
        ]);
        await refitTurnedDown(prisma, teamId, icp.id, attachedLeads.map((lead) => lead.id), written);

        return NextResponse.json(campaign, { status: 201 });
    } catch (error: any) {
        console.error("POST /api/campaigns error:", error);
        return NextResponse.json({ error: internalErrorMessage(error, "Internal Server Error") }, { status: 500 });
    }
}
