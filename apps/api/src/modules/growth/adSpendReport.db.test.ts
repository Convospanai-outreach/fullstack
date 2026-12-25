/** Cost per lead against a real Postgres: which leads carry a campaign is SQL. Same guard as channelReport.db.test.ts. */
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Spend } from "./adSpendRules";

const DISPOSABLE = ["/craftmyfunnel_api_ci", "/cmf_mcp_review"];
const target = (() => { try { return new URL(process.env["DATABASE_URL"] ?? ""); } catch { return null; } })();
const disposable = !!target && ["localhost", "127.0.0.1"].includes(target.hostname) && DISPOSABLE.includes(target.pathname);

const india = (date: string, time = "00:00") => new Date(`${date}T${time}:00+05:30`);
const WEEK = { from: india("2026-12-14"), to: india("2026-12-21") };

/*
 * Worked by hand. Week: Mon 14 to Sun 20 Dec. Before: Mon 7 to Sun 13 Dec.
 * Diwali: 31,000.00 INR for December, 1,000.00 a day: 7,000.00 in each week. Total 7,000.00 a week.
 * Ad leads in the week (5): two name Diwali (one twice, one in capitals), one names New year, one came before names were
 * saved, one was first captured without a name. One has a meeting. Cost per lead 7,000 / 5 = 1,400.00; per meeting 7,000.00.
 * Diwali: 7,000 / 2 = 3,500.00. Ad leads before: 1, so 7,000.00.
 */
describe.skipIf(!disposable)("ad spend report with a real database", () => {
    let prisma: typeof import("@/lib/db")["prisma"];
    let getSpendReport: typeof import("./adSpendReport")["getSpendReport"];
    const [teamA, teamB] = [`cost-a-${randomUUID()}`, `cost-b-${randomUUID()}`];
    const teams = { teamId: { in: [teamA, teamB] } };

    beforeAll(async () => {
        ({ prisma } = await import("@/lib/db"));
        ({ getSpendReport } = await import("./adSpendReport"));
        const { saveSpend } = await import("./adSpend");
        await prisma.team.createMany({ data: [teamA, teamB].map((id) => ({ id, name: "Cost test" })) });
        const spend = (over: Partial<Spend>): Spend => ({ channel: "meta_ads", campaignName: "Diwali", startDate: "2026-12-01", endDate: "2026-12-31", amount: 3_100_000, currency: "INR", ...over });
        const save = (teamId: string, row: Spend) => saveSpend(teamId, "user-1", [{ row: 1, spend: row }], { entry: "MANUAL", approves: () => true });
        await save(teamA, spend({}));
        await save(teamB, spend({ amount: 6_200_000 }));

        const lead = async (teamId: string, createdAt: Date, ...names: Array<string | null>) => {
            const { id } = await prisma.lead.create({ data: { teamId, source: "FACEBOOK_LEADS", createdAt } });
            for (const [i, campaignName] of names.entries()) {
                await prisma.leadActivity.create({
                    data: { leadId: id, channel: "FACEBOOK_LEADS", type: "LEAD_CAPTURED", title: "Captured", createdAt: new Date(createdAt.getTime() + i * 60_000), metadata: { formId: "f", ...(campaignName ? { campaignName } : {}) } },
                });
            }
            return id;
        };
        const met = await lead(teamA, india("2026-12-14"), "Diwali", "Diwali");
        await prisma.meeting.create({ data: { teamId: teamA, leadId: met, title: "Call", startTime: WEEK.to, endTime: WEEK.to, createdAt: india("2026-12-15") } });
        await lead(teamA, india("2026-12-20", "23:59"), " DIWALI ");
        await lead(teamA, india("2026-12-16"), "New year", "Diwali");
        await lead(teamA, india("2026-12-16"), null);
        await lead(teamA, india("2026-12-16"), null, "Diwali");
        await lead(teamA, india("2026-12-13", "23:59"), "Diwali");
        await lead(teamA, india("2026-12-21"), "Diwali");
        await prisma.lead.create({ data: { teamId: teamA, source: "landing_page", createdAt: india("2026-12-16") } });
        await lead(teamB, india("2026-12-16"), "Diwali");
    }, 60_000);

    afterAll(async () => {
        if (!prisma) return;
        await prisma.meeting.deleteMany({ where: teams });
        await prisma.leadActivity.deleteMany({ where: { lead: teams } });
        await prisma.lead.deleteMany({ where: teams });
        await prisma.team.deleteMany({ where: { id: { in: [teamA, teamB] } } });
    });

    it("gives the hand-worked numbers", async () => {
        const report = await getSpendReport(teamA, WEEK, india("2026-12-24"));
        expect(report.lines).toEqual([{
            channel: "meta_ads", label: "Facebook and Instagram ads", currency: "INR",
            current: { spend: 700_000, isPart: true, coveredDays: 7, days: 7, leads: 5, meetings: 1, costPerLead: 140_000, costPerMeeting: 700_000 },
            previous: { spend: 700_000, isPart: true, coveredDays: 7, days: 7, leads: 1, meetings: 0, costPerLead: 700_000, costPerMeeting: null },
        }]);
        expect(report.campaigns).toEqual({
            rows: [{ campaignName: "Diwali", currency: "INR", spend: 700_000, isPart: true, leads: 2, costPerLead: 350_000 }],
            leads: 5, leadsWithoutCampaign: 2, leadsWithoutSpend: 1,
        });
    });

    it("shows another team only its own spend and leads", async () => {
        const report = await getSpendReport(teamB, WEEK, india("2026-12-24"));
        expect(report.lines[0]!.current).toMatchObject({ spend: 1_400_000, leads: 1, costPerLead: 1_400_000 });
        expect(report.campaigns).toMatchObject({ leads: 1, rows: [{ leads: 1 }] });
    });
});
