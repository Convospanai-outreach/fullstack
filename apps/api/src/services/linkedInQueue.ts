import { prisma } from "@/lib/db";
import { doNotContactStatuses } from "@/lib/leadOptOut";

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

// How many invitations the person may still be shown: today's share of the weekly cap. The due list shows the
// longest-waiting ones and holds the rest; follow-up messages are never held.
export async function inviteSlots(userId: string, now = new Date()) {
    const [cap, week, day] = await Promise.all([
        getWeeklyInviteCap(userId),
        invitesSince(userId, new Date(now.getTime() - 7 * DAY)),
        invitesSince(userId, new Date(now.getTime() - DAY)),
    ]);
    return { cap, left: Math.max(0, Math.min(Math.ceil(cap / 5) - day, cap - week)) };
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

// People this person invited or messaged in the last 30 days who haven't replied, newest first, so an
// acceptance or reply can still be logged once no step card is left for them.
export async function recentLinkedInContacts(userId: string, teamId: string, now = new Date()) {
    const rows = await prisma.leadActivity.findMany({
        where: {
            createdBy: userId,
            type: "LINKEDIN_OUTREACH_DONE",
            createdAt: { gte: new Date(now.getTime() - 30 * DAY) },
            lead: {
                teamId,
                linkedIn: { not: null },
                channelStatuses: { none: { channel: "LINKEDIN", status: "REPLIED" } },
                // Do-not-contact is left out before the limit. A bounced email doesn't stop LinkedIn.
                NOT: { status: { in: doNotContactStatuses(), mode: "insensitive" } },
            },
        },
        orderBy: { createdAt: "desc" },
        distinct: ["leadId"],
        // Above what the highest weekly limit can log in 30 days.
        take: 1000,
        select: {
            leadId: true,
            createdAt: true,
            metadata: true,
            lead: {
                select: {
                    fullName: true, company: true, linkedIn: true,
                    leadActivities: {
                        where: { createdBy: userId, type: { in: ["LINKEDIN_OUTREACH_DONE", "LINKEDIN_INVITE_ACCEPTED", "LINKEDIN_REPLIED"] } },
                        select: { type: true, createdAt: true, metadata: true },
                    },
                },
            },
        },
    });
    // Outreach logged before the kind was saved is neither, and is not taken for an invitation.
    const kindOf = (metadata: unknown) => (metadata as { kind?: string } | null)?.kind;
    return rows
        // A later capture resets the channel status, so the logged reply is what counts.
        .filter((row) => !row.lead.leadActivities.some((item) => item.type === "LINKEDIN_REPLIED" && item.createdAt >= row.createdAt))
        .map((row) => {
            const history = row.lead.leadActivities;
            const invited = history.some((item) => item.type === "LINKEDIN_OUTREACH_DONE" && kindOf(item.metadata) === "invite");
            return {
                leadId: row.leadId,
                name: row.lead.fullName || "",
                company: row.lead.company || "",
                profileUrl: row.lead.linkedIn || "",
                kind: kindOf(row.metadata) || "contact",
                contactedAt: row.createdAt.toISOString(),
                canAccept: invited && !history.some((item) => item.type === "LINKEDIN_INVITE_ACCEPTED"),
            };
        });
}
