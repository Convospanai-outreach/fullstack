/**
 * "Sent" on the campaign page and the dashboard, against a real Postgres: an email's status moves on from "sent" when it
 * is answered or bounces. Same guard as growth/channelReport.db.test.ts: it writes rows, so it runs only against a
 * throwaway loopback database (CI's API job).
 */
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const DISPOSABLE = ["/craftmyfunnel_api_ci", "/cmf_mcp_review"];
const target = (() => { try { return new URL(process.env["DATABASE_URL"] ?? ""); } catch { return null; } })();
const disposable = !!target && ["localhost", "127.0.0.1"].includes(target.hostname) && DISPOSABLE.includes(target.pathname);

describe.skipIf(!disposable)("sent email counts with a real database", () => {
    let prisma: typeof import("@/lib/db")["prisma"];
    const teamId = `sent-db-${randomUUID()}`;
    let campaignId: string;

    beforeAll(async () => {
        ({ prisma } = await import("@/lib/db"));
        await prisma.team.create({ data: { id: teamId, name: "Sent count test" } });
        campaignId = (await prisma.campaign.create({ data: { teamId, name: "Campaign" } })).id;
        const leadId = (await prisma.lead.create({ data: { teamId, campaignId } })).id;
        const now = new Date();
        const rows = [
            { status: "sent" }, { status: "delivered", openedAt: now }, { status: "replied", openedAt: now, repliedAt: now },
            { status: "bounced", bouncedAt: now }, { status: "unsubscribed", unsubscribedAt: now },
            { status: "draft" }, { status: "queued" }, { status: "failed" },
        ];
        for (const row of rows) await prisma.email.create({ data: { leadId, campaignId, subject: "Hi", body: "Hi", ...row } });
        // One person writing three times, and an AI agent's note: neither is another email answered.
        for (const platform of ["EMAIL", "EMAIL", "EMAIL", "INTERNAL_NOTE"]) {
            await prisma.message.create({ data: { leadId, content: "Hi", direction: "INBOUND", platform } });
        }
    });

    afterAll(async () => {
        await prisma.message.deleteMany({ where: { lead: { teamId } } });
        await prisma.email.deleteMany({ where: { campaignId } });
        await prisma.lead.deleteMany({ where: { teamId } });
        await prisma.campaign.deleteMany({ where: { teamId } });
        await prisma.team.delete({ where: { id: teamId } });
    });

    it("keeps an answered or bounced email in the campaign's sent count, and counts answered emails as replies", async () => {
        const { analyticsService } = await import("./analyticsService");
        expect(await analyticsService.getCampaignFunnel(campaignId)).toEqual({ sent: 5, opened: 2, clicked: 0, replied: 1 });
        const days = await analyticsService.getActivityTimeline(campaignId);
        expect(days.reduce((total, day) => total + day.sent, 0)).toBe(5);
    });

    it("keeps them in the dashboard's sent count too", async () => {
        const { analyticsService } = await import("./service/analyticsService");
        expect((await analyticsService.getStats(teamId)).overview.emailStats).toMatchObject({ sent: 5, opened: 2, openRate: 40 });
    });
});
