/**
 * How many leads a campaign has completed, against a real Postgres. Same guard as growth/channelReport.db.test.ts: it
 * writes rows, so it runs only against a throwaway loopback database (CI's API job).
 */
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const teamId = `done-db-${randomUUID()}`;

const DISPOSABLE = ["/craftmyfunnel_api_ci", "/cmf_mcp_review"];
const target = (() => { try { return new URL(process.env["DATABASE_URL"] ?? ""); } catch { return null; } })();
const disposable = !!target && ["localhost", "127.0.0.1"].includes(target.hostname) && DISPOSABLE.includes(target.pathname);

describe.skipIf(!disposable)("completed leads with a real database", () => {
    let prisma: typeof import("@/lib/db")["prisma"];
    let sequenceCampaign: string;
    let directCampaign: string;

    beforeAll(async () => {
        ({ prisma } = await import("@/lib/db"));
        await prisma.team.create({ data: { id: teamId, name: "Completed leads test" } });
        sequenceCampaign = (await prisma.campaign.create({ data: { teamId, name: "Sequence" } })).id;
        directCampaign = (await prisma.campaign.create({ data: { teamId, name: "Direct", completedCount: 7 } })).id;
        const [first, second] = await Promise.all(["One", "Two"].map((name) => prisma.campaignSequence.create({ data: { teamId, campaignId: sequenceCampaign, name } })));
        const enroll = async (status: string, exitReason: string | null, leadId?: string, sequenceId = first!.id) => {
            const id = leadId ?? (await prisma.lead.create({ data: { teamId, campaignId: sequenceCampaign } })).id;
            await prisma.sequenceEnrollment.create({ data: { teamId, sequenceId, leadId: id, campaignId: sequenceCampaign, status, exitReason } });
            return id;
        };
        const finished = await enroll("COMPLETED", null);
        await enroll("COMPLETED", null, finished, second!.id); // the same lead counts once
        await enroll("EXITED", "replied");
        await enroll("EXITED", "meeting_booked");
        // What SequenceService.stopEnrollmentsForLead saves when a person marks a reply in the Action Inbox.
        const marked = await enroll("ACTIVE", null);
        const { SequenceService } = await import("@/modules/email-campaigner/service/sequenceService");
        await SequenceService.stopEnrollmentsForLead(teamId, marked, "EXIT_REPLY_INTERESTED");
        await enroll("EXITED", "bounced");
        await enroll("ACTIVE", null);
    });

    afterAll(async () => {
        await prisma.sequenceEnrollment.deleteMany({ where: { teamId } });
        await prisma.campaignSequence.deleteMany({ where: { teamId } });
        await prisma.lead.deleteMany({ where: { teamId } });
        await prisma.campaign.deleteMany({ where: { teamId } });
        await prisma.team.delete({ where: { id: teamId } });
    });

    const counts = (rows: Array<{ id: string; completedCount: number }>) => Object.fromEntries(rows.map((row) => [row.id, row.completedCount]));
    const expected = () => ({ [sequenceCampaign]: 4, [directCampaign]: 7 });

    it("counts finished and answered sequence leads once each", async () => {
        const { withCompletedLeads } = await import("./completedLeads");
        const rows = await prisma.campaign.findMany({ where: { teamId }, select: { id: true, completedCount: true } });
        expect(counts(await withCompletedLeads(teamId, rows))).toEqual(expected());
    });

    it("counts them on the dashboard", async () => {
        const { analyticsService } = await import("@/modules/analytics/service/analyticsService");
        expect(counts((await analyticsService.getStats(teamId)).campaignPerformance!)).toEqual(expected());
    });
});
