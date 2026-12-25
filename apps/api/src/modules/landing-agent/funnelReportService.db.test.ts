/**
 * The funnel's "Contacted" step against a real Postgres: it is all SQL, which a mocked test can't check. Same guard as
 * growth/channelReport.db.test.ts: it writes rows, so it runs only against a throwaway loopback database (CI's API job).
 */
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const DISPOSABLE = ["/craftmyfunnel_api_ci", "/cmf_mcp_review"];
const target = (() => { try { return new URL(process.env["DATABASE_URL"] ?? ""); } catch { return null; } })();
const disposable = !!target && ["localhost", "127.0.0.1"].includes(target.hostname) && DISPOSABLE.includes(target.pathname);

const at = (value: string) => new Date(`${value}Z`);
const range = { from: at("2026-12-01T00:00"), to: at("2026-12-08T00:00") };

describe.skipIf(!disposable)("the landing funnel with a real database", () => {
    let prisma: typeof import("@/lib/db")["prisma"];
    let report: Awaited<ReturnType<typeof import("./funnelReportService")["getFunnelReport"]>>;
    const teamId = `funnel-db-${randomUUID()}`;

    beforeAll(async () => {
        ({ prisma } = await import("@/lib/db"));
        const { getFunnelReport } = await import("./funnelReportService");
        await prisma.team.create({ data: { id: teamId, name: "Funnel report test" } });
        const campaign = await prisma.campaign.create({ data: { teamId, name: "Campaign" } });
        const landingCampaign = await prisma.landingCampaign.create({ data: { teamId, name: "Landing", prompt: "test" } });
        const page = await prisma.landingPage.create({ data: { teamId, campaignId: landingCampaign.id, slug: teamId, renderedJson: {} } });

        const signUp = async (name: string, createdAt: Date) => {
            const email = `${name}-${teamId}@example.com`;
            await prisma.landingLead.create({ data: { teamId, campaignId: landingCampaign.id, landingPageId: page.id, email, createdAt } });
            return (await prisma.lead.create({ data: { teamId, email, createdAt } })).id;
        };
        const mail = async (leadId: string, status: string, createdAt: Date, sentAt?: Date) => {
            const row = await prisma.email.create({ data: { leadId, campaignId: campaign.id, subject: "Hi", body: "Hi", status, createdAt } });
            if (sentAt) await prisma.emailEvent.create({ data: { teamId, emailId: row.id, leadId, type: "SENT", createdAt: sentAt } });
        };

        // Written to but nothing went out.
        const unsent = await signUp("unsent", at("2026-12-02T09:00"));
        for (const status of ["draft", "draft_ready", "queued", "failed"]) await mail(unsent, status, at("2026-12-02T10:00"));
        // A draft written an hour after sign-up and sent two days after it.
        const later = await signUp("later", at("2026-12-02T09:00"));
        await mail(later, "sent", at("2026-12-02T10:00"), at("2026-12-04T09:00"));
        // A draft written before sign-up and sent a day after it.
        const earlier = await signUp("earlier", at("2026-12-02T09:00"));
        await mail(earlier, "sent", at("2026-12-01T09:00"), at("2026-12-03T09:00"));
        // No SENT event, so the row's own date is used: after sign-up for one, before it for the other.
        await mail(await signUp("no-event", at("2026-12-02T09:00")), "sent", at("2026-12-05T09:00"));
        await mail(await signUp("old-mail", at("2026-12-02T09:00")), "sent", at("2026-12-01T09:00"));

        report = await getFunnelReport({ teamId, range });
    });

    afterAll(async () => {
        await prisma.emailEvent.deleteMany({ where: { teamId } });
        await prisma.email.deleteMany({ where: { campaign: { teamId } } });
        await prisma.landingLead.deleteMany({ where: { teamId } });
        await prisma.landingPage.deleteMany({ where: { teamId } });
        await prisma.landingCampaign.deleteMany({ where: { teamId } });
        await prisma.campaign.deleteMany({ where: { teamId } });
        await prisma.lead.deleteMany({ where: { teamId } });
        await prisma.team.delete({ where: { id: teamId } });
    });

    it("counts a lead as contacted only once an email has gone out, dated by when it did", () => {
        const contacted = report.steps.find((step) => step.key === "first_contact");
        expect(contacted).toMatchObject({ count: 3, medianSecondsFromPrevious: 2 * 24 * 60 * 60 });
        expect(report.sources.rows).toEqual([expect.objectContaining({ leads: 5, contacted: 3 })]);
    });
});
