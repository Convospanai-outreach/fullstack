import { NextResponse } from "next/server";
import { getCurrentContext } from "@/lib/auth";
import { checkTeamPermission, TeamRole } from "@/lib/permissions";
import { enrollCampaignLeads } from "@/lib/campaigns/enrollment";
import { hasSendingChannel, NO_SENDING_CHANNEL_BODY } from "@/lib/campaigns/sendingChannel";
import { checkCampaignStartApproval } from "@/lib/governance/campaignStartApproval";
import { JobQueue } from "@/lib/queue";
import { checkCredits } from "@/lib/credits";
import { internalErrorMessage } from "@/lib/internalError";
import { summarizeCampaignSendGate } from "@/modules/governance/campaignSendGate";

export const dynamic = "force-dynamic";

// What the API worker sets aside per lead. An email prompt has at most 7000 characters, which is 3 credits with the
// answer (estimateCreditsForPrompt in the API); real use is often less. The AI editor reads the email in a second call.
const LOOK_UP_CREDITS = 1;
const AI_CALL_CREDITS = 3;

/**
 * Unified "start outreach" action (roadmap 2.12 / B-12).
 *
 * The campaign detail page previously had two divergent start paths: "Activate"
 * (which flipped status then fire-and-forgot POST /run, swallowing failures) and
 * the Sequence tab's "Enroll". This routes both to one guarded action: if the
 * campaign has a saved sequence with runnable steps, enrol its leads into that
 * sequence; otherwise hand it to the API worker, which writes one email per lead
 * (lead check, critic, message check and message approval all sit there). Either way the campaign is marked active only when the start actually
 * succeeds, and any failure is returned to the caller instead of being logged
 * and dropped.
 */
export async function POST(
    _request: Request,
    { params }: { params: Promise<{ id: string }> }
) {
    try {
        const { userId, teamId } = await getCurrentContext();
        if (!userId || !teamId) {
            return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
        }
        if (!(await checkTeamPermission(userId, teamId, TeamRole.MEMBER))) {
            return NextResponse.json({ error: "Insufficient permissions" }, { status: 403 });
        }

        const { prisma } = await import("@/lib/db");
        const { id: campaignId } = await params;

        const campaign = await prisma.campaign.findFirst({
            where: { id: campaignId, teamId },
        });
        if (!campaign) {
            return NextResponse.json({ error: "Campaign not found" }, { status: 404 });
        }

        if (!(await hasSendingChannel(teamId))) {
            return NextResponse.json(NO_SENDING_CHANNEL_BODY, { status: 409 });
        }

        const gate = await checkCampaignStartApproval({ teamId, userId, campaignId });
        if (!gate.allowed) {
            return NextResponse.json(gate.body, { status: gate.status });
        }

        // DPDP send gate (team setting, off by default). Refuse when it would stop every lead; otherwise start and
        // tell the caller how many it will skip (each send is gated again, per lead, at send time).
        const dpdp = await summarizeCampaignSendGate(teamId, campaignId);
        if (dpdp.gateOn && dpdp.total > 0 && dpdp.blocked === dpdp.total) {
            return NextResponse.json(
                { error: `${dpdp.reason}: none of this campaign's ${dpdp.total} leads can be contacted yet. Record consent or a public source first.`, code: "NO_LAWFUL_BASIS", blocked: dpdp.blocked, total: dpdp.total },
                { status: 409 },
            );
        }
        const blockedNote = dpdp.gateOn && dpdp.blocked > 0 ? { blocked: dpdp.blocked, blockedReason: dpdp.reason } : {};

        const enroll = await enrollCampaignLeads(campaignId, teamId);

        if (enroll.ok) {
            // A saved, runnable sequence exists → enrolment is the start. Mark the
            // campaign active only now that the enrolment succeeded.
            await prisma.campaign.update({ where: { id: campaignId }, data: { status: "active" } });
            return NextResponse.json({
                success: true,
                mode: "sequence",
                status: "active",
                candidates: enroll.candidates,
                enrolled: enroll.enrolled,
                alreadyEnrolled: enroll.alreadyEnrolled,
                ...blockedNote,
                ...(enroll.message ? { message: enroll.message } : {}),
            });
        }

        if (enroll.code === "UNSUPPORTED_STEP") {
            // The user built a sequence but it can't run yet — surface it rather
            // than silently falling back to the direct-draft path.
            return NextResponse.json({ error: enroll.error }, { status: 400 });
        }

        // NO_SEQUENCE → one email per lead, written by the API worker. An empty campaign would do nothing: say so.
        const leadCount = await prisma.lead.count({ where: { campaignId, teamId } });
        if (leadCount === 0) {
            return NextResponse.json(
                { error: "This campaign has no leads and no sequence. Assign leads or build a sequence before starting." },
                { status: 400 },
            );
        }

        // The worker skips a lead that has an email of this campaign, and writes nothing for a lead it cannot pay for.
        const [toWrite, policy] = await Promise.all([
            prisma.lead.count({ where: { campaignId, teamId, emails: { none: { campaignId } } } }),
            prisma.organizationPolicy.findUnique({ where: { organizationId: teamId }, select: { checksMessages: true } }),
        ]);
        const perLead = LOOK_UP_CREDITS + AI_CALL_CREDITS * (policy?.checksMessages ? 2 : 1);
        const credits = toWrite * perLead;
        if (!(await checkCredits(teamId, credits))) {
            return NextResponse.json(
                { error: `Starting this campaign can take ${credits} credits, up to ${perLead} per lead, and your team has fewer. Add credits or assign fewer leads.`, code: "NOT_ENOUGH_CREDITS" },
                { status: 402 },
            );
        }

        await JobQueue.enqueue("campaign_execution", { campaignId, teamId, userId }, { teamId, priority: 1 });
        // Queued means started. The worker marks the campaign active too, so a status not saved here is no failed start.
        await prisma.campaign.update({ where: { id: campaignId }, data: { status: "active" } })
            .catch((error) => console.error("Campaign status not saved after its start was queued:", campaignId, error));
        return NextResponse.json({
            success: true,
            mode: "launch",
            status: "active",
            leads: toWrite,
            ...blockedNote,
        });
    } catch (error: any) {
        console.error("POST /api/campaigns/[id]/start error:", error);
        return NextResponse.json({ error: internalErrorMessage(error, "Internal Server Error") }, { status: 500 });
    }
}
