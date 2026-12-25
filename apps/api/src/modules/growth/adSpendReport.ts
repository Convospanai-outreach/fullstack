// What ad spend bought: cost per new lead and per lead with a meeting, by channel (docs/product/METRICS.md). Leads and
// meetings come from the channel report, so both tables on the Channels page show the same numbers.
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import { localDate } from "@/modules/inbox/localDay";
import { savedSpend } from "./adSpend";
import { campaignKey, coveredDays, daysIn, shareOf, type Spend } from "./adSpendRules";
import { getChannelReport, type ChannelReport } from "./channelReport";
import { CHANNELS, type ChannelKey } from "./channels";
import { previousPeriod, type Period } from "./period";

/** Amounts are in the currency's smallest unit. A cost is null when there is nothing to divide by, or no spend. */
export type SpendNumbers = {
    /** Null when no spend is entered for any day of the period. */
    spend: number | null;
    /** The spend includes a share of an entry that also covers other days. */
    isPart: boolean;
    coveredDays: number;
    days: number;
    leads: number;
    meetings: number;
    costPerLead: number | null;
    costPerMeeting: number | null;
};
export type SpendLine = { channel: ChannelKey; label: string; currency: string; current: SpendNumbers; previous: SpendNumbers };
export type CampaignCosts = {
    rows: Array<{ campaignName: string; currency: string; spend: number; isPart: boolean; leads: number; costPerLead: number | null }>;
    /** New leads of the ads channel; how many carry no campaign name; and how many name a campaign with no spend here. */
    leads: number;
    leadsWithoutCampaign: number;
    leadsWithoutSpend: number;
};
export type SpendReport = {
    period: Period;
    previousPeriod: Period;
    /** The team has entered spend, for whatever dates. */
    hasSpend: boolean;
    lines: SpendLine[];
    /** Null when the ads channel has no spend in the period. Only its leads carry a campaign. */
    campaigns: CampaignCosts | null;
};

const ADS: ChannelKey = "meta_ads";
const ADS_SOURCES = CHANNELS.find(({ key }) => key === ADS)!.sources;

const dateText = (date: Date) => localDate(date).toISOString().slice(0, 10);
const cost = (spend: number, count: number) => (count > 0 ? Math.round(spend / count) : null);

function groupBy<T>(items: T[], keyOf: (item: T) => string): T[][] {
    const groups = new Map<string, T[]>();
    for (const item of items) {
        const key = keyOf(item);
        if (!groups.has(key)) groups.set(key, []);
        groups.get(key)!.push(item);
    }
    return [...groups.values()];
}

function numbersFor(entries: Spend[], period: Period, { leads, meetings }: { leads: number; meetings: number }): SpendNumbers {
    const covered = coveredDays(entries, period);
    const { amount, isPart } = shareOf(entries, period);
    const spend = covered > 0 ? amount : null;
    return {
        spend, isPart, coveredDays: covered, days: daysIn(period), leads, meetings,
        costPerLead: spend === null ? null : cost(spend, leads),
        costPerMeeting: spend === null ? null : cost(spend, meetings),
    };
}

// The campaign is saved on the activity that captured the lead. A person can answer several ads: the first one made the lead.
function leadsByCampaign(teamId: string, { from, to }: Period) {
    return prisma.$queryRaw<Array<{ campaignName: string | null; leads: number }>>(Prisma.sql`
        SELECT a.campaign AS "campaignName", COUNT(*)::int AS leads
        FROM "Lead" l
        LEFT JOIN LATERAL (
            SELECT act.metadata ->> 'campaignName' AS campaign
            FROM "LeadActivity" act
            WHERE act."leadId" = l.id AND act.type = 'LEAD_CAPTURED' AND act.channel = 'FACEBOOK_LEADS'
            ORDER BY act."createdAt", act.id
            LIMIT 1
        ) a ON true
        WHERE l."teamId" = ${teamId} AND l."createdAt" >= ${from} AND l."createdAt" < ${to}
          AND lower(trim(l.source)) IN (${Prisma.join([...ADS_SOURCES])})
        GROUP BY 1
    `);
}

async function campaignCosts(teamId: string, entries: Spend[], period: Period): Promise<CampaignCosts | null> {
    const spent = entries.filter((entry) => entry.channel === ADS && coveredDays([entry], period) > 0);
    if (spent.length === 0) return null;

    const leads = await leadsByCampaign(teamId, period);
    const leadsWhere = (matches: (key: string) => boolean) =>
        leads.filter(({ campaignName }) => matches(campaignKey(campaignName ?? ""))).reduce((sum, row) => sum + row.leads, 0);
    const named = spent.filter(({ campaignName }) => campaignName);
    const withSpend = new Set(named.map(({ campaignName }) => campaignKey(campaignName)));
    const rows = groupBy(named, ({ campaignName, currency }) => JSON.stringify([campaignKey(campaignName), currency])).map((group) => {
        const { campaignName, currency } = group[0]!;
        const { amount: spend, isPart } = shareOf(group, period);
        const own = leadsWhere((key) => key === campaignKey(campaignName));
        return { campaignName, currency, spend, isPart, leads: own, costPerLead: cost(spend, own) };
    });
    return {
        rows: rows.sort((a, b) => a.currency.localeCompare(b.currency) || b.spend - a.spend || a.campaignName.localeCompare(b.campaignName)),
        leads: leadsWhere(() => true),
        leadsWithoutCampaign: leadsWhere((key) => key === ""),
        leadsWithoutSpend: leadsWhere((key) => key !== "" && !withSpend.has(key)),
    };
}

/** The team's entries that touch either period. `hasSpend` as in the report. */
export async function readSpendEntries(teamId: string, period: Period, before: Period): Promise<{ hasSpend: boolean; entries: Spend[] }> {
    if ((await prisma.adSpend.count({ where: { teamId } })) === 0) return { hasSpend: false, entries: [] };
    return { hasSpend: true, entries: await savedSpend(prisma, teamId, dateText(before.from), dateText(period.to)) };
}

/** `channels` is the channel report of the same two periods. */
export function spendLines(entries: Spend[], channels: ChannelReport["channels"], period: Period, before: Period): SpendLine[] {
    return channels.flatMap(({ key, label, current, previous }) =>
        groupBy(entries.filter(({ channel }) => channel === key), ({ currency }) => currency)
            .map((group) => ({
                channel: key, label, currency: group[0]!.currency,
                current: numbersFor(group, period, current),
                previous: numbersFor(group, before, previous),
            }))
            // Entries are read by whole days, so one can fall just outside both periods.
            .filter((line) => line.current.spend !== null || line.previous.spend !== null)
            .sort((a, b) => a.currency.localeCompare(b.currency)));
}

export async function getSpendReport(teamId: string, period: Period, now: Date): Promise<SpendReport> {
    const before = previousPeriod(period, now);
    const { hasSpend, entries } = await readSpendEntries(teamId, period, before);
    if (entries.length === 0) return { period, previousPeriod: before, hasSpend, lines: [], campaigns: null };
    const [{ channels }, campaigns] = await Promise.all([getChannelReport(teamId, period, now), campaignCosts(teamId, entries, period)]);
    return { period, previousPeriod: before, hasSpend, lines: spendLines(entries, channels, period, before), campaigns };
}
