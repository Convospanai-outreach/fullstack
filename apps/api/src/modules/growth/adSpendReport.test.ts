import { beforeEach, describe, expect, it, vi } from "vitest";

const { count, findMany, queryRaw, getChannelReport } = vi.hoisted(() => ({ count: vi.fn(), findMany: vi.fn(), queryRaw: vi.fn(), getChannelReport: vi.fn() }));
vi.mock("@/lib/db", () => ({ prisma: { adSpend: { count, findMany }, $queryRaw: queryRaw } }));
vi.mock("./channelReport", () => ({ getChannelReport }));

import { CHANNELS } from "./channels";
import { getSpendReport, readSpendEntries, spendLines } from "./adSpendReport";
import type { ChannelReport } from "./channelReport";

// Mon 14 Dec to Sun 20 Dec, against Mon 7 Dec to Sun 13 Dec.
const india = (date: string) => new Date(`${date}T00:00:00+05:30`);
const WEEK = { from: india("2026-12-14"), to: india("2026-12-21") };
const NOW = india("2026-12-24");

const entry = (over: Record<string, unknown> = {}) =>
    ({ id: "x", channel: "meta_ads", campaignName: "", startDate: new Date("2026-12-14"), endDate: new Date("2026-12-20"), amount: 100_000, currency: "INR", ...over });
const leadsIn = (leads: Record<string, [number, number, number, number]>) => ({
    channels: CHANNELS.map(({ key, label }) => {
        const [now, met, before, metBefore] = leads[key] ?? [0, 0, 0, 0];
        return { key, label, current: { leads: now, meetings: met }, previous: { leads: before, meetings: metBefore } };
    }),
});
const line = async (channel: string, currency = "INR") => (await getSpendReport("team-1", WEEK, NOW)).lines.find((item) => item.channel === channel && item.currency === currency)!;

describe("getSpendReport", () => {
    beforeEach(() => {
        count.mockReset().mockResolvedValue(1);
        findMany.mockReset().mockResolvedValue([entry()]);
        queryRaw.mockReset().mockResolvedValue([]);
        getChannelReport.mockReset().mockResolvedValue(leadsIn({ meta_ads: [30, 4, 8, 0] }));
    });

    it("counts nothing for a team with no spend", async () => {
        count.mockResolvedValue(0);
        expect(await getSpendReport("team-1", WEEK, NOW)).toMatchObject({ hasSpend: false, lines: [], campaigns: null });
        expect(getChannelReport).not.toHaveBeenCalled();
        expect(findMany).not.toHaveBeenCalled();
    });

    it("divides the spend by the channel's new leads and by those with a meeting, with both beside it", async () => {
        expect(await line("meta_ads")).toEqual({
            channel: "meta_ads", label: "Facebook and Instagram ads", currency: "INR",
            // 1,000.00 over 30 leads is 33.33; over 4 meetings, 250.00.
            current: { spend: 100_000, isPart: false, coveredDays: 7, days: 7, leads: 30, meetings: 4, costPerLead: 3_333, costPerMeeting: 25_000 },
            previous: { spend: null, isPart: false, coveredDays: 0, days: 7, leads: 8, meetings: 0, costPerLead: null, costPerMeeting: null },
        });
        expect(getChannelReport).toHaveBeenCalledWith("team-1", WEEK, NOW);
    });

    it("gives no cost when there is nothing to divide by, and still shows the spend", async () => {
        getChannelReport.mockResolvedValue(leadsIn({}));
        expect((await line("meta_ads")).current).toMatchObject({ spend: 100_000, leads: 0, costPerLead: null, costPerMeeting: null });
    });

    it("says how many days the spend covers, and when it is a share, in each period", async () => {
        // Thu 10 Dec to Tue 15 Dec, 6 days at 100 a day: four days before and two in the week.
        findMany.mockResolvedValue([entry({ startDate: new Date("2026-12-10"), endDate: new Date("2026-12-15"), amount: 60_000 })]);
        const { current, previous } = await line("meta_ads");
        expect(current).toMatchObject({ spend: 20_000, isPart: true, coveredDays: 2, days: 7 });
        expect(previous).toMatchObject({ spend: 40_000, isPart: true, coveredDays: 4, costPerLead: 5_000 });
    });

    it("keeps currencies on their own lines, and channels in the table's order", async () => {
        findMany.mockResolvedValue([entry({ currency: "USD", amount: 500 }), entry(), entry({ channel: "landing_pages" })]);
        const { lines } = await getSpendReport("team-1", WEEK, NOW);
        expect(lines.map(({ channel, currency, current }) => [channel, currency, current.spend])).toEqual([["landing_pages", "INR", 100_000], ["meta_ads", "INR", 100_000], ["meta_ads", "USD", 500]]);
    });

    it("gives the Growth Pulse the same lines from a channel report it already has, without reading campaigns", async () => {
        const before = { from: india("2026-12-07"), to: WEEK.from };
        const { hasSpend, entries } = await readSpendEntries("team-1", WEEK, before);
        const { channels } = await getChannelReport() as ChannelReport;
        getChannelReport.mockClear();
        const lines = spendLines(entries, channels, WEEK, before);
        expect(hasSpend).toBe(true);
        expect(getChannelReport).not.toHaveBeenCalled();
        expect(queryRaw).not.toHaveBeenCalled();
        expect(lines).toEqual((await getSpendReport("team-1", WEEK, NOW)).lines);
    });

    it("has no line for an entry that starts the day after the period, though it is read", async () => {
        findMany.mockResolvedValue([entry({ startDate: new Date("2026-12-21"), endDate: new Date("2026-12-27") })]);
        expect(await getSpendReport("team-1", WEEK, NOW)).toMatchObject({ hasSpend: true, lines: [] });
    });

    it("has no lines when the team's spend is for other dates", async () => {
        findMany.mockResolvedValue([]);
        expect(await getSpendReport("team-1", WEEK, NOW)).toMatchObject({ hasSpend: true, lines: [], campaigns: null });
    });

    it("gives a campaign's cost only from leads that name it, ignoring case and outer spaces", async () => {
        findMany.mockResolvedValue([entry({ campaignName: "Diwali" }), entry({ campaignName: "New year", amount: 5_000 }), entry({ channel: "linkedin", campaignName: "Diwali" })]);
        queryRaw.mockResolvedValue([{ campaignName: " DIWALI", leads: 6 }, { campaignName: "diwali", leads: 4 }, { campaignName: "Old one", leads: 3 }, { campaignName: "", leads: 2 }, { campaignName: null, leads: 15 }]);
        expect((await getSpendReport("team-1", WEEK, NOW)).campaigns).toEqual({
            rows: [
                { campaignName: "Diwali", currency: "INR", spend: 100_000, isPart: false, leads: 10, costPerLead: 10_000 },
                { campaignName: "New year", currency: "INR", spend: 5_000, isPart: false, leads: 0, costPerLead: null },
            ],
            leads: 30, leadsWithoutCampaign: 17, leadsWithoutSpend: 3,
        });
    });

    it("has campaign rows only for spend that names a campaign", async () => {
        queryRaw.mockResolvedValue([{ campaignName: "Diwali", leads: 6 }]);
        expect((await getSpendReport("team-1", WEEK, NOW)).campaigns).toEqual({ rows: [], leads: 6, leadsWithoutCampaign: 0, leadsWithoutSpend: 6 });
        findMany.mockResolvedValue([entry({ channel: "linkedin", campaignName: "Diwali" })]);
        expect((await getSpendReport("team-1", WEEK, NOW)).campaigns).toBeNull();
    });
});
