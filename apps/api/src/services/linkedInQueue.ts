import { prisma } from "@/lib/db";

// The assisted LinkedIn queue: how many invitations a person may be shown, and what they have done.
// Nothing here contacts anyone; the person sends everything on LinkedIn themselves.

export const DEFAULT_WEEKLY_INVITE_CAP = 50;
export const MAX_WEEKLY_INVITE_CAP = 200;
// Kept with the extension's other per-person settings; the extension state sync leaves this key out.
export const QUEUE_SETTINGS_KEY = "cmf_queue_settings";

const DAY = 24 * 60 * 60 * 1000;

export async function getWeeklyInviteCap(userId: string): Promise<number> {
    const row = await prisma.extensionStateItem.findUnique({
        where: { userId_key_item: { userId, key: QUEUE_SETTINGS_KEY, item: "" } },
        select: { value: true },
    });
    const cap = Number((row?.value as { weeklyInviteCap?: unknown } | null)?.weeklyInviteCap);
    return Number.isInteger(cap) && cap >= 1 && cap <= MAX_WEEKLY_INVITE_CAP ? cap : DEFAULT_WEEKLY_INVITE_CAP;
}

export async function setWeeklyInviteCap(userId: string, cap: number) {
    const value = { weeklyInviteCap: cap };
    const now = new Date();
    await prisma.extensionStateItem.upsert({
        where: { userId_key_item: { userId, key: QUEUE_SETTINGS_KEY, item: "" } },
        update: { value, deleted: false, changedAt: now },
        create: { userId, key: QUEUE_SETTINGS_KEY, item: "", value, changedAt: now },
    });
}

// Invitations the person has logged, across their teams: the cap belongs to their one LinkedIn account.
const invitesSince = (userId: string, since: Date) =>
    prisma.leadActivity.count({
        where: { createdBy: userId, type: "LINKEDIN_OUTREACH_DONE", createdAt: { gte: since }, metadata: { path: ["kind"], equals: "invite" } },
    });

// Holds back invitation steps beyond today's share of the weekly cap. Steps arrive oldest first, so the
// longest-waiting invitations are the ones shown. Follow-up messages are never held.
export async function applyInviteCap<T extends { kind: string }>(steps: T[], userId: string, now = new Date()) {
    const [cap, week, day] = await Promise.all([
        getWeeklyInviteCap(userId),
        invitesSince(userId, new Date(now.getTime() - 7 * DAY)),
        invitesSince(userId, new Date(now.getTime() - DAY)),
    ]);
    let left = Math.max(0, Math.min(Math.ceil(cap / 5) - day, cap - week));
    const shown = steps.filter((step) => step.kind !== "invite" || left-- > 0);
    return { steps: shown, cap, heldBack: steps.length - shown.length };
}

// What the person logged in this team over the last 7 and 30 days.
export async function linkedInCounts(userId: string, teamId: string, now = new Date()) {
    const count = (type: string, days: number, extra: Record<string, unknown> = {}) =>
        prisma.leadActivity.count({
            where: { createdBy: userId, type, createdAt: { gte: new Date(now.getTime() - days * DAY) }, lead: { teamId }, ...extra },
        });
    const period = async (days: number) => {
        const [invites, accepted, replies] = await Promise.all([
            count("LINKEDIN_OUTREACH_DONE", days, { metadata: { path: ["kind"], equals: "invite" } }),
            count("LINKEDIN_INVITE_ACCEPTED", days),
            count("LINKEDIN_REPLIED", days),
        ]);
        return { invites, accepted, replies };
    };
    const [week, month] = await Promise.all([period(7), period(30)]);
    return { week, month };
}
