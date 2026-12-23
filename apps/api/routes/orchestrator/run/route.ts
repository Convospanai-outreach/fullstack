import { NextRequest, NextResponse } from "next/server";
import { getCurrentContextFromRequest } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { JobQueue } from "@/lib/queue";
import { enforcePolicy } from "@/lib/governance/guard";
import { campaignAudienceNotReady, findApprovedCampaignStartId } from "@/lib/governance/campaignStartApproval";
import { hasSendingChannel, NO_SENDING_CHANNEL_BODY } from "@/lib/campaigns/sendingChannel";
import { checkPlacementGate } from "@/lib/campaigns/placementGate";
import { audit } from "@/lib/governance/audit";
import { checkLimits } from "@/lib/governance/limits";
import { AUDIENCE_NOT_READY } from "../../../../../packages/db/leadCheck";

export async function POST(req: NextRequest) {
  const { userId, teamId: callerTeamId } = await getCurrentContextFromRequest(req);
  if (!userId || !callerTeamId) {
    return new NextResponse("Unauthorized", { status: 401 });
  }

  const body = await req.json();
  const { campaignId } = body;

  if (!campaignId) {
    return NextResponse.json(
      { error: "campaignId is required" },
      { status: 400 }
    );
  }

  const { startDate } = body;
  const processAt = startDate ? new Date(startDate) : null;

  // Scoped by the caller's own team, not just any campaign id - otherwise any
  // authenticated user could run/schedule another team's campaign by guessing
  // its id, since governance checks below were keyed off the campaign's own
  // teamId rather than the caller's.
  const campaign = await prisma.campaign.findFirst({ where: { id: campaignId, teamId: callerTeamId } });
  if (!campaign) return new NextResponse("Campaign not found", { status: 404 });
  const teamId = callerTeamId;

  if (!(await hasSendingChannel(teamId))) {
    return NextResponse.json(NO_SENDING_CHANNEL_BODY, { status: 409 });
  }

  const placement = await checkPlacementGate(teamId, campaignId);
  if (!placement.allowed) return NextResponse.json(placement.body, { status: placement.status });
  if (await campaignAudienceNotReady(teamId, campaignId)) return NextResponse.json(AUDIENCE_NOT_READY, { status: 409 });

  // GOVERNANCE CHECKS
  try {
    await checkLimits(teamId, "CAMPAIGN_RUN");
    await enforcePolicy({
      orgId: teamId,
      userId,
      action: "CAMPAIGN_RUN",
      // The UI never sends an approvalId; the approved CAMPAIGN_START request is looked up for it.
      payload: { campaignId, scheduled: !!startDate, approvalId: body.approvalId ?? await findApprovedCampaignStartId(teamId, campaignId) ?? undefined }
    });
  } catch (error: any) {
    return NextResponse.json({ error: error.message }, { status: 403 });
  }

  // If scheduled, update campaign status immediately for UI feedback. Scoped by teamId (in
  // addition to the membership check enforcePolicy just did above) and only runs after that
  // check passes - it previously ran unconditionally before any team-membership was verified,
  // letting any authenticated user reschedule any team's campaign by guessing its id.
  if (startDate) {
    await prisma.campaign.updateMany({
      where: { id: campaignId, teamId },
      data: {
        status: "scheduled",
        scheduledStart: processAt
      }
    });
  }

  const job = await JobQueue.enqueue("campaign_execution", { campaignId, userId }, { processAt });

  // Mandatory Audit Logging
  await audit({
    actorId: userId,
    orgId: teamId,
    action: startDate ? "CAMPAIGN_SCHEDULED" : "CAMPAIGN_RUN",
    entity: "Campaign",
    entityId: campaignId,
    metadata: { scheduled: !!startDate, jobId: job.id },
  });

  return NextResponse.json({
    ok: true,
    jobId: job.id,
    message: startDate ? "Campaign scheduled" : "Campaign execution job enqueued",
  });
}
