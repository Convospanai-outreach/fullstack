import { prisma } from "@/lib/db";
import { JobPayload } from "@/lib/queue";
import { logger } from "@/lib/logger";
import { saveLandingAnswersToLead } from "@/modules/lead-properties/leadCustomFields";
import { consentAllowsContact, consentRecordOf } from "@/modules/landing-agent/leadConsent";
import { recordCaptureConsent } from "@/modules/governance/captureConsent";
import { isOptedOutStatus, optedOutStatuses } from "@/lib/leadOptOut";

// The form's ticked consent box as a ledger row: the wording the person saw, the page and the time are the proof.
async function recordFormConsent(landingLead: { rawPayload: unknown; ipAddress?: string | null }, leadId: string) {
    const record = consentRecordOf(landingLead.rawPayload);
    if (record?.given !== true) return;
    await recordCaptureConsent({
        leadId,
        userId: null,
        method: "WEB_FORM",
        channel: "EMAIL",
        notes: "Ticked the consent box on a landing page form",
        proof: `${record.text} | page: ${record.pageSlug} | at: ${record.at}`,
        ipAddress: landingLead.ipAddress ?? null,
    });
}

/**
 * Promotes a public /p/:slug funnel-page form submission (LandingLead) into the
 * real Lead/Campaign pipeline. Dedupes by email within the team, mirroring the
 * same findFirst-then-update-or-create pattern csvIngestionService already uses.
 */
export async function handleLandingLeadIntake(payload: JobPayload) {
    const { landingLeadId, teamId } = payload;

    if (!landingLeadId) {
        throw new Error("Landing lead identifier (landingLeadId) is missing in payload");
    }
    if (!teamId) {
        throw new Error("teamId is missing in payload");
    }

    const landingLead = await prisma.landingLead.findFirst({
        where: { id: landingLeadId, teamId },
        include: {
            campaign: { select: { linkedCampaignId: true } },
            landingPage: { select: { slug: true, team: { select: { name: true } }, instantConfirmation: true } },
        },
    });

    if (!landingLead) {
        logger.warn(`[LandingLeadIntake] LandingLead ${landingLeadId} not found for team ${teamId} — skipping`);
        return { created: false, reason: "landing_lead_not_found" };
    }

    const email = landingLead.email?.trim().toLowerCase() || undefined;
    const campaignId = landingLead.campaign.linkedCampaignId || undefined;
    // The landing form's consent box. Only ever sets consentObtained to true, never back to false.
    const consentGiven = consentRecordOf(landingLead.rawPayload)?.given === true;
    // Only a ticked consent box sends the lead to Mautic: its journeys can send mail. A form with no box,
    // or a box that was not ticked, stays out. (Plan nurture and the Meta event keep their own rule.)
    const mauticAllowed = consentGiven;

    // Creator funnel: a sign-up through a keyword auto-reply link joins the lead that auto-reply
    // went to (socialLinkMerge.ts). Anything it can't merge safely takes the normal path below.
    if (landingLead.socialToken) {
        let mergedLeadId: string | null = null;
        try {
            const { mergeSignupIntoSocialLead } = await import("@/modules/creator-funnel/socialLinkMerge");
            mergedLeadId = await mergeSignupIntoSocialLead(landingLead, campaignId);
        } catch (error) {
            logger.warn(`[LandingLeadIntake] Social link merge failed for ${landingLeadId}: ${error instanceof Error ? error.message : error}`);
        }
        if (mergedLeadId) {
            await saveLandingAnswersToLead(teamId, mergedLeadId, landingLead.rawPayload);
            await recordFormConsent(landingLead, mergedLeadId);
            // The merged lead gets consent only when it was given, and never for an opted-out lead.
            if (consentGiven) await prisma.lead.updateMany({ where: { id: mergedLeadId, teamId, NOT: { status: { in: optedOutStatuses(), mode: "insensitive" } } }, data: { consentObtained: true } });
            await recordFirstTouch(teamId, mergedLeadId, landingLead.utmContent);
            await scoreNewLead(mergedLeadId);
            if (mauticAllowed) await pushToMautic(mergedLeadId, teamId);
            await advanceCreatorFunnel(mergedLeadId, teamId);
            await recordOptIn(landingLead, mergedLeadId);
            await joinPlanNurture(landingLead, mergedLeadId);
            await sendConfirmation(landingLead, mergedLeadId);
            await joinDrip(landingLead, mergedLeadId);
            return { created: false, leadId: mergedLeadId, merged: true };
        }
    }

    if (email) {
        const existing = await prisma.lead.findFirst({
            where: { email, teamId },
        });

        if (existing) {
            // Scoped by teamId here too, not just the pre-check above - same anti-pattern
            // already fixed under OPEN-99/109/110/118/120/121/122/123/127/128.
            const result = await prisma.lead.updateMany({
                where: { id: existing.id, teamId },
                data: {
                    campaignId: campaignId || existing.campaignId,
                    fullName: landingLead.name?.trim() || existing.fullName || undefined,
                    phone: landingLead.phone?.trim() || existing.phone || undefined,
                    company: landingLead.company?.trim() || existing.company || undefined,
                    jobTitle: landingLead.title?.trim() || existing.jobTitle || undefined,
                    source: existing.source || "landing_page",
                    ...(consentGiven && !isOptedOutStatus(existing.status) ? { consentObtained: true } : {}),
                },
            });

            if (result.count === 0) {
                logger.warn(`[LandingLeadIntake] Lead ${existing.id} no longer belongs to team ${teamId} — skipping update`);
                return { created: false, reason: "lead_not_found" };
            }

            await saveLandingAnswersToLead(teamId, existing.id, landingLead.rawPayload);
            await recordFormConsent(landingLead, existing.id);
            await recordFirstTouch(teamId, existing.id, landingLead.utmContent);
            await scoreNewLead(existing.id);
            if (mauticAllowed) await pushToMautic(existing.id, teamId);
            await advanceCreatorFunnel(existing.id, teamId);
            await recordOptIn(landingLead, existing.id);
            await joinPlanNurture(landingLead, existing.id);
            await sendConfirmation(landingLead, existing.id);
            await joinDrip(landingLead, existing.id);
            return { created: false, leadId: existing.id };
        }
    }

    const createdLead = await prisma.lead.create({
        data: {
            teamId,
            campaignId,
            email,
            fullName: landingLead.name?.trim() || undefined,
            phone: landingLead.phone?.trim() || undefined,
            company: landingLead.company?.trim() || undefined,
            jobTitle: landingLead.title?.trim() || undefined,
            source: "landing_page",
            status: "NEW",
            ...(consentGiven ? { consentObtained: true } : {}),
        },
    });

    await saveLandingAnswersToLead(teamId, createdLead.id, landingLead.rawPayload);
    await recordFormConsent(landingLead, createdLead.id);
    await recordFirstTouch(teamId, createdLead.id, landingLead.utmContent);
    await scoreNewLead(createdLead.id);
    if (mauticAllowed) await pushToMautic(createdLead.id, teamId);
    await advanceCreatorFunnel(createdLead.id, teamId);
    await recordOptIn(landingLead, createdLead.id);
    await joinPlanNurture(landingLead, createdLead.id);
    await sendConfirmation(landingLead, createdLead.id);
    await joinDrip(landingLead, createdLead.id);
    return { created: true, leadId: createdLead.id };
}

// What a sign-up that joined a social lead gets afterwards, for sign-ups that don't come through a
// LandingLead (the Mautic form webhook). Each step is best-effort, like the intake above.
export async function afterSocialSignup(teamId: string, leadId: string, utmContent: string | null) {
    await recordFirstTouch(teamId, leadId, utmContent);
    await scoreNewLead(leadId);
    await pushToMautic(leadId, teamId);
    await advanceCreatorFunnel(leadId, teamId);
}

// Creator funnel: a sign-up on a launch plan's lead-magnet page joins the plan's nurture emails
// when that plan's nurture is switched on (playbookSwitches.ts). Never fails the intake job.
async function joinPlanNurture(landingLead: { teamId: string; landingPageId: string; rawPayload?: unknown }, leadId: string) {
    // A form whose consent box was not ticked gets no automatic emails.
    if (!consentAllowsContact(landingLead.rawPayload)) {
        logger.info(`[LandingLeadIntake] Plan nurture skipped for lead ${leadId}: consent not given`);
        return;
    }
    try {
        const { enrollPlanNurture } = await import("@/modules/creator-funnel/playbookSwitches");
        const skipped = await enrollPlanNurture(landingLead, leadId);
        if (skipped && skipped !== "no switched-on plan for this page") logger.info(`[LandingLeadIntake] Plan nurture skipped for lead ${leadId}: ${skipped}`);
    } catch (error) {
        logger.warn(`[LandingLeadIntake] Plan nurture enrollment failed for lead ${leadId}: ${error instanceof Error ? error.message : error}`);
    }
}

// A sign-up on a page with a switched-on drip playbook (welcome, resource download) joins it. Runs last, so
// a lead already in the plan nurture or the instant confirmation sequence is left alone. Never fails the job.
async function joinDrip(landingLead: { teamId: string; landingPageId: string; rawPayload?: unknown }, leadId: string) {
    try {
        const { enrollDripOnSignup } = await import("@/modules/playbooks/dripTriggers");
        const skipped = await enrollDripOnSignup(landingLead, leadId);
        if (skipped && skipped !== "no playbook for this page") logger.info(`[LandingLeadIntake] Drip playbook skipped for lead ${leadId}: ${skipped}`);
    } catch (error) {
        logger.warn(`[LandingLeadIntake] Drip playbook enrollment failed for lead ${leadId}: ${error instanceof Error ? error.message : error}`);
    }
}

// Phase 9: the page's optional instant confirmation to the lead (instantConfirmation.ts). Never fails the intake job.
async function sendConfirmation(landingLead: Parameters<typeof import("@/modules/landing-agent/instantConfirmation").sendInstantConfirmation>[0], leadId: string) {
    try {
        const { sendInstantConfirmation } = await import("@/modules/landing-agent/instantConfirmation");
        await sendInstantConfirmation(landingLead, leadId);
    } catch (error) {
        logger.warn(`[LandingLeadIntake] Instant confirmation failed for lead ${leadId}: ${error instanceof Error ? error.message : error}`);
    }
}

// Creator funnel: the page's WhatsApp opt-in, recorded as consent when the lead kept the phone
// number it was given for (whatsappOptIn.ts). Never fails the intake job; the lead is already saved.
async function recordOptIn(landingLead: Parameters<typeof import("@/modules/creator-funnel/whatsappOptIn").recordWhatsappOptIn>[0], leadId: string) {
    if (!landingLead.whatsappConsent) return;
    try {
        const { recordWhatsappOptIn } = await import("@/modules/creator-funnel/whatsappOptIn");
        if (!(await recordWhatsappOptIn(landingLead, leadId))) logger.info(`[LandingLeadIntake] WhatsApp opt-in for ${landingLead.id} not recorded on lead ${leadId} (no matching phone, opted out, or already recorded)`);
    } catch (error) {
        logger.warn(`[LandingLeadIntake] WhatsApp opt-in failed for lead ${leadId}: ${error instanceof Error ? error.message : error}`);
    }
}

// Creator funnel: when the page URL's utm_content names one of the team's posts and the lead has
// no first touch yet, that post brought them in (Content ROI). Never fails the intake job.
async function recordFirstTouch(teamId: string, leadId: string, utmContent: string | null) {
    if (!utmContent) return;
    try {
        const { setFirstTouchPost } = await import("@/modules/creator-funnel/contentRoi");
        await setFirstTouchPost(teamId, leadId, utmContent);
    } catch (error) {
        logger.warn(`[LandingLeadIntake] First-touch attribution failed for lead ${leadId}: ${error instanceof Error ? error.message : error}`);
    }
}

// Creator funnel (teams with the flag on): a landing-page opt-in moves the lead to MOFU.
// Never fails the intake job; the lead is already saved.
async function advanceCreatorFunnel(leadId: string, teamId: string) {
    try {
        const { isCreatorFunnelEnabled } = await import("@/modules/creator-funnel/featureGate");
        if (!(await isCreatorFunnelEnabled(teamId))) return;
        const { applyFunnelEvent } = await import("@/modules/creator-funnel/funnelStageService");
        await applyFunnelEvent(teamId, leadId, "landing_opt_in");
    } catch (error) {
        logger.warn(`[LandingLeadIntake] Creator funnel stage update failed for lead ${leadId}: ${error instanceof Error ? error.message : error}`);
    }
}

// Feeds Mautic's funnel view/segmentation for real landing-page captures. One-way
// (app -> Mautic) - see mauticService.ts's header for the send-ownership invariant.
// A no-op (not an error) whenever Mautic isn't configured for this environment.
async function pushToMautic(leadId: string, teamId: string) {
    try {
        const { mauticService } = await import("@/modules/mautic-integration/service/mauticService");
        const result = await mauticService.pushLead(leadId, teamId);
        if (result.status === "error") {
            logger.warn(`[LandingLeadIntake] Mautic push failed for lead ${leadId}: ${result.details}`);
        }
    } catch (error) {
        logger.warn(`[LandingLeadIntake] Mautic push threw for lead ${leadId}:`, error as any);
    }
}

async function scoreNewLead(leadId: string) {
    try {
        const { leadScoringService } = await import("@/modules/scoring");
        await leadScoringService.scoreAndPersist(leadId);
    } catch (error) {
        logger.warn(`[LandingLeadIntake] Post-intake scoring failed for lead ${leadId}:`, error as any);
    }
}
