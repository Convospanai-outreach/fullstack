import { prisma } from "@/lib/db";
import { noteEmailFailed, noteEmailSent } from "@/lib/emailHealth";
import { appUrl } from "@/lib/appUrl";
import { SYSTEM_EMAIL_FROM } from "@/lib/notifications";
import { logger } from "@/lib/logger";
import { getTeamSubscription } from "@/modules/billing/service/seats";
import { DEFAULT_TIMEZONE } from "@/modules/inbox/localDay";

// Emails a Pilot team's approvers when approvals have waited more than 18 hours. Each approval is reminded about once
// (ApprovalRequest.nudgedAt). The email carries counts and times only, never lead names or draft text: it leaves the
// app, and some teams pay to keep that data masked.

const HOUR_MS = 60 * 60 * 1000;
export const NUDGE_AFTER_MS = 18 * HOUR_MS;
// Drafts arrive all day, so without a gap a team would get a reminder on every sweep. Four hours still reaches every
// approval before the shortest (24-hour) deadline.
export const NUDGE_GAP_MS = 4 * HOUR_MS;

// "Pilot" is the customer-facing name of the PRO plan.
const PILOT_PLAN = "PRO";

type Queue = { count: number; oldestHours: number; nextExpiry: Date | null };

async function isPilotTeam(teamId: string, now: Date): Promise<boolean> {
    const subscription = await getTeamSubscription(teamId);
    return subscription?.plan.name === PILOT_PLAN && subscription.status === "active" && subscription.currentPeriodEnd > now;
}

export function nudgeEmail(queue: Queue) {
    const one = queue.count === 1;
    const when = queue.nextExpiry?.toLocaleString("en-IN", { timeZone: DEFAULT_TIMEZONE, day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });
    const lines = [
        `${queue.count} approval${one ? " is" : "s are"} waiting for you. ${one ? "It" : "The oldest"} has waited ${queue.oldestHours} hours.`,
        ...(when ? [`${one ? "It" : "The next one"} expires on ${when} IST. Approvals that expire are rejected automatically.`] : []),
    ];
    const review = appUrl("/inbox?tab=approvals");
    const settings = appUrl("/settings/notifications");
    const stop = "To stop these emails, turn off Campaign Updates";
    return {
        subject: `${queue.count} approval${one ? "" : "s"} waiting in CraftMyFunnel`,
        text: [...lines, "", `Review: ${review}`, "", `${stop}: ${settings}`].join("\n"),
        html: `${lines.map((line) => `<p>${line}</p>`).join("")}<p><a href="${review}">Review approvals</a></p><p style="font-size:12px"><a href="${settings}">${stop}</a></p>`,
    };
}

export async function sendApprovalNudges(now: Date = new Date()) {
    const result = { teams: 0, emails: 0, failed: 0 };
    const apiKey = process.env["RESEND_API_KEY"];
    if (!apiKey) return result;

    const undecided = { status: "PENDING", OR: [{ autoDenyAt: null }, { autoDenyAt: { gt: now } }] };
    const overdue = { ...undecided, nudgedAt: null, createdAt: { lte: new Date(now.getTime() - NUDGE_AFTER_MS) } };
    const teams = await prisma.approvalRequest.findMany({ where: overdue, distinct: ["teamId"], select: { teamId: true } });
    if (teams.length === 0) return result;

    const { Resend } = await import("resend");
    const resend = new Resend(apiKey);

    for (const { teamId } of teams) {
        let claimed = false;
        let sent = 0;
        let failed = 0;
        // One team's failure must not stop the rest.
        try {
            if (!(await isPilotTeam(teamId, now))) continue;
            const recent = await prisma.approvalRequest.findFirst({
                where: { teamId, nudgedAt: { gt: new Date(now.getTime() - NUDGE_GAP_MS) } },
                select: { id: true },
            });
            if (recent) continue;

            // Claim before sending, so two workers never both remind the team.
            claimed = (await prisma.approvalRequest.updateMany({ where: { ...overdue, teamId }, data: { nudgedAt: now } })).count > 0;
            if (!claimed) continue;

            const pending = await prisma.approvalRequest.findMany({
                where: { ...undecided, teamId },
                orderBy: { createdAt: "asc" },
                select: { createdAt: true, autoDenyAt: true },
            });
            if (!pending[0]) continue; // all decided since the claim
            const expiries = pending.flatMap((p) => (p.autoDenyAt ? [p.autoDenyAt.getTime()] : []));
            const queue: Queue = {
                count: pending.length,
                oldestHours: Math.floor((now.getTime() - pending[0].createdAt.getTime()) / HOUR_MS),
                nextExpiry: expiries.length ? new Date(Math.min(...expiries)) : null,
            };
            const email = nudgeEmail(queue);
            const approvers = await prisma.teamMember.findMany({
                where: { teamId, status: "active", role: { in: ["owner", "admin"] }, user: { suspendedAt: null } },
                select: {
                    user: {
                        select: {
                            id: true, email: true,
                            settings: { select: { notifications: { select: { emailGlobal: true, emailCampaign: true } } } },
                        },
                    },
                },
            });

            for (const { user } of approvers) {
                if (!user) continue;
                // No settings row means the defaults, so email is on.
                const prefs = user.settings?.notifications;
                if (!prefs || (prefs.emailGlobal && prefs.emailCampaign)) {
                    const response = await resend.emails
                        .send(
                            { from: SYSTEM_EMAIL_FROM, to: user.email, subject: email.subject, html: email.html, text: email.text },
                            { idempotencyKey: `approval-nudge:${teamId}:${user.id}:${now.getTime()}` }
                        )
                        .catch((error: unknown) => ({ error }));
                    if (response.error) {
                        failed++;
                        noteEmailFailed((response.error as { statusCode?: number | null }).statusCode);
                    } else {
                        sent++;
                        noteEmailSent();
                        result.emails++;
                    }
                }
            }
        } catch (error) {
            failed++;
            noteEmailFailed(-1);
            logger.error(`[ApprovalNudge] Failed for team ${teamId}: ${error instanceof Error ? error.message : error}`);
        }

        if (sent > 0) result.teams++;
        result.failed += failed;
        // Nobody was reached: release the claim so the next sweep tries again. If anyone was, keep it, so nobody is
        // messaged twice.
        if (claimed && failed > 0 && sent === 0) {
            await prisma.approvalRequest
                .updateMany({ where: { teamId, nudgedAt: now }, data: { nudgedAt: null } })
                .catch((error: unknown) => logger.error(`[ApprovalNudge] Could not release team ${teamId}: ${error instanceof Error ? error.message : error}`));
        }
    }
    return result;
}
