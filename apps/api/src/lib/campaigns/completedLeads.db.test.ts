/**
 * How many leads a campaign has completed, against a real Postgres. Same guard as growth/channelReport.db.test.ts: it
 * writes rows, so it runs only against a throwaway loopback database (CI's API job).
 */
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

const teamId = `done-db-${randomUUID()}`;
vi.mock("@/lib/auth", () => ({ getCurrentContext: async () => ({ userId: "user-1", teamId }) }));
vi.mock("@/lib/permissions", () => ({ authorizeRole: async () => {}, TeamRole: { VIEWER: "VIEWER", MEMBER: "MEMBER" } }));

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
    const expected = () => ({ [sequenceCampaign]: 3, [directCampaign]: 7 });

    it("counts finished and answered sequence leads in the campaign list", async () => {
        const { GET } = await import("../../../routes/campaigns/route");
        const body = await (await GET(new Request("http://localhost/api/campaigns"))).json();
        expect(counts(body)).toEqual(expected());
    });

    it("counts them on the campaign's own page", async () => {
        const { GET } = await import("../../../routes/campaigns/[id]/route");
        const body = await (await GET(new Request("http://localhost"), { params: Promise.resolve({ id: sequenceCampaign }) })).json();
        expect(body.completedCount).toBe(3);
    });

    it("counts them on the dashboard", async () => {
        const { analyticsService } = await import("@/modules/analytics/service/analyticsService");
        expect(counts((await analyticsService.getStats(teamId)).campaignPerformance!)).toEqual(expected());
    });
});
