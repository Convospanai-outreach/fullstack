// Who gets the Monday Growth Pulse email, when, and only once. runWeeklyPulse() sends the last full week on Monday from 9:00
// to 12:59, India time. The worker calls it once per UTC clock hour, which begins at half past in India: the tries come at
// about 9:30, 10:30, 11:30 and 12:30, and a send that fails is tried again at the next one.
// WeeklyPulseLog's unique (userId, teamId, weekStart) is the claim, as DigestLog is for the daily email. What the email
// says is in pulseEmail.ts. The rules are in docs/product/METRICS.md.
import type { UserRole } from "@prisma/client";
import type { Resend } from "resend";
import { prisma } from "@/lib/db";
import { noteEmailFailed, noteEmailSent } from "@/lib/emailHealth";
import { TeamRole, getRoleRank } from "@/lib/permissions";
import { localDate, localHour } from "@/modules/inbox/localDay";
import { getGrowthPulse } from "./growthPulse";
import { lastWeek } from "./period";
import { renderPulseEmail, type PulseEmailData } from "./pulseEmail";

const MONDAY = 1;
const FIRST_HOUR = 9;
const LAST_HOUR = 12;
// The web app keeps these two out of the pulse page and of the notification settings (apps/web/src/proxy.ts).
const NO_PULSE_PAGE: UserRole[] = ["CALLER", "CMS_EDITOR"];

type Recipient = { id: string; email: string; name: string | null; teamName: string | null };

const message = (error: unknown) => (error instanceof Error ? error.message : error);

/** Active members who can open the page and have not switched the email off, by team, with what the email needs. */
async function readRecipients() {
    const members = await prisma.teamMember.findMany({
        where: { status: "active", user: { suspendedAt: null, enterpriseRole: { notIn: NO_PULSE_PAGE } } },
        select: {
            teamId: true,
            role: true,
            team: { select: { name: true } },
            user: {
                select: {
                    id: true, email: true, name: true,
                    settings: { select: { notifications: { select: { emailGlobal: true, weeklyPulseEnabled: true } } } },
                },
            },
        },
    });
    const teamsOf = new Map<string, Set<string>>();
    for (const { user, teamId } of members) {
        if (user) teamsOf.set(user.id, (teamsOf.get(user.id) ?? new Set()).add(teamId));
    }

    // By person inside each team: nothing in the database stops two memberships of the same team.
    const teams = new Map<string, Map<string, Recipient>>();
    for (const { user, teamId, team, role } of members) {
        if (!user || getRoleRank(role as TeamRole) < getRoleRank(TeamRole.VIEWER)) continue;
        // No settings row means the defaults, so the email is on.
        const prefs = user.settings?.notifications;
        if (prefs && (!prefs.emailGlobal || !prefs.weeklyPulseEnabled)) continue;
        const people = teams.get(teamId) ?? new Map<string, Recipient>();
        people.set(user.id, { id: user.id, email: user.email, name: user.name, teamName: teamsOf.get(user.id)!.size > 1 ? team.name : null });
        teams.set(teamId, people);
    }
    return teams;
}

const nothingHappened = ({ current, previous }: PulseEmailData["pulse"]["numbers"]) =>
    [current, previous].every((week) => week.leads + week.replies + week.meetings + week.won === 0);

/** Claims the week for this person, sends, and gives the claim back if it did not go out. Null when another worker has it. */
async function sendTo(person: Recipient, teamId: string, weekStart: Date, pulse: PulseEmailData["pulse"], resend: Resend) {
    const { SYSTEM_EMAIL_FROM } = await import("@/lib/notifications");
    const email = renderPulseEmail({ recipientName: person.name, teamName: person.teamName, pulse });
    const claim = { userId: person.id, teamId, weekStart };
    const who = `user ${person.id} in team ${teamId}`;
    try {
        await prisma.weeklyPulseLog.create({ data: claim });
    } catch (error) {
        if ((error as { code?: string } | null)?.code === "P2002") return null;
        throw error;
    }

    // The same key at every try, so an email that went out although its answer was lost is not sent twice.
    const { error } = await resend.emails
        .send(
            { from: SYSTEM_EMAIL_FROM, to: person.email, subject: email.subject, html: email.html, text: email.text },
            { idempotencyKey: `weekly-pulse:${person.id}:${teamId}:${weekStart.toISOString().slice(0, 10)}` }
        )
        .catch((thrown: unknown) => ({ error: thrown as { name?: string; statusCode?: number | null } }));
    if (!error) {
        noteEmailSent();
        return "sent" as const;
    }
    // Resend knows the key with another text: an earlier try reached it, and the numbers have moved since.
    if (error.name === "invalid_idempotent_request") {
        console.warn(`[WeeklyPulse] Resend already had this week's email for ${who}; not sent again.`);
        return "alreadySent" as const;
    }

    noteEmailFailed(error.statusCode);
    console.error(`[WeeklyPulse] Resend did not take the email for ${who}: ${error.name ?? "unknown error"}`);
    await prisma.weeklyPulseLog.delete({ where: { userId_teamId_weekStart: claim } }).catch((failure: unknown) => {
        console.error(`[WeeklyPulse] Could not release ${who}, so this week's email will not be tried again:`, message(failure));
    });
    return "failed" as const;
}

export async function runWeeklyPulse(now = new Date()) {
    const result = { sent: 0, alreadySent: 0, skippedTeams: 0, failed: 0 };
    const hour = localHour(now);
    if (localDate(now).getUTCDay() !== MONDAY || hour < FIRST_HOUR || hour > LAST_HOUR) return result;

    const flag = await prisma.featureFlag.findUnique({ where: { key: "growth_pulse" }, select: { isEnabled: true } });
    if (!flag?.isEnabled) return result;

    const apiKey = process.env["RESEND_API_KEY"];
    if (!apiKey) {
        console.warn("[WeeklyPulse] RESEND_API_KEY is not set; skipping the weekly growth email.");
        return result;
    }
    const resend = new (await import("resend")).Resend(apiKey);

    const week = lastWeek(now);
    const weekStart = localDate(week.from);
    const [teams, logs] = await Promise.all([
        readRecipients(),
        prisma.weeklyPulseLog.findMany({ where: { weekStart }, select: { userId: true, teamId: true } }),
    ]);
    for (const { userId, teamId } of logs) teams.get(teamId)?.delete(userId);

    for (const [teamId, people] of teams) {
        if (people.size === 0) continue;
        try {
            const pulse = await getGrowthPulse(teamId, week, now);
            if (pulse.isNewTeam || nothingHappened(pulse.numbers)) {
                result.skippedTeams++;
                continue;
            }
            for (const person of people.values()) {
                const outcome = await sendTo(person, teamId, weekStart, pulse, resend).catch((error: unknown) => {
                    noteEmailFailed(-1); // our own fault, not Resend's
                    console.error(`[WeeklyPulse] Failed for user ${person.id} in team ${teamId}:`, message(error));
                    return "failed" as const;
                });
                if (outcome) result[outcome]++;
            }
        } catch (error) {
            result.failed++;
            noteEmailFailed(-1);
            console.error(`[WeeklyPulse] Failed for team ${teamId}:`, message(error));
        }
    }
    return result;
}
