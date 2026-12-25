// Decides what each entry would do to the spend a team has saved. The preview and the save both use this, so they agree.
import { createHash } from "node:crypto";
import type { SpendRow } from "./adSpendCsv";
import { campaignKey, clashes, fitsColumn, spendKey, type Spend } from "./adSpendRules";

export type SavedSpend = Spend & { id: string };
export type SpendLine = {
    /** More than one when rows of the file had the same key and were added together. */
    rows: number[];
    spend: Spend;
    outcome: "add" | "unchanged" | "replace";
    savedId?: string;
    previousAmount?: number;
};
export type SpendPlan = { lines: SpendLine[]; refused: Array<{ row: number; reason: string }> };

/** Stands for what a plan would write. A save sends back the one its preview showed, and goes ahead only if it is still the same. */
export const planId = ({ lines }: SpendPlan) => createHash("sha256").update(JSON.stringify(lines)).digest("hex");

const dayText = new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", day: "numeric", month: "short", year: "numeric" });

export function describeSpend({ campaignName, startDate, endDate }: Spend): string {
    const [start, end] = [startDate, endDate].map((date) => dayText.format(new Date(date)));
    return `${campaignName || "no campaign name"}, ${start === end ? start : `${start} to ${end}`}`;
}

const TWICE = "The same money would count twice.";
export const clashText = (saved: Spend) => `Overlaps spend already saved: ${describeSpend(saved)}. ${TWICE}`;

// Finds what an entry clashes with. A named campaign can only clash with itself or with a total, so the rest is not read.
function clashFinder<T>(items: T[], spendOf: (item: T) => Spend) {
    const groups = new Map<string, T[]>();
    const add = (key: string, item: T) => { groups.has(key) ? groups.get(key)!.push(item) : groups.set(key, [item]); };
    const groupKey = (spend: Spend, campaign: string) => JSON.stringify([spend.channel, spend.currency, campaign]);
    for (const item of items) {
        const spend = spendOf(item);
        add(groupKey(spend, `=${campaignKey(spend.campaignName)}`), item);
        add(groupKey(spend, "*"), item);
    }
    // By start date, with the latest end so far, so a search looks only at entries near its own dates and not at all of them.
    const sorted = new Map([...groups].map(([key, group]) => {
        group.sort((a, b) => (spendOf(a).startDate < spendOf(b).startDate ? -1 : spendOf(a).startDate > spendOf(b).startDate ? 1 : 0));
        let latest = "";
        return [key, { group, latestEnd: group.map((item) => (latest = spendOf(item).endDate > latest ? spendOf(item).endDate : latest)) }];
    }));
    const findIn = ({ group, latestEnd }: { group: T[]; latestEnd: string[] }, spend: Spend): T | undefined => {
        let [low, high] = [0, group.length]; // ends at the first entry that starts after this one is over
        while (low < high) {
            const middle = (low + high) >> 1;
            if (spendOf(group[middle]!).startDate <= spend.endDate) low = middle + 1;
            else high = middle;
        }
        for (let i = low - 1; i >= 0 && latestEnd[i]! >= spend.startDate; i--) {
            if (clashes(spend, spendOf(group[i]!))) return group[i];
        }
        return undefined;
    };
    return (spend: Spend): T | undefined => {
        const name = campaignKey(spend.campaignName);
        const keys = name ? [`=${name}`, "="] : ["*"];
        for (const key of keys) {
            const near = sorted.get(groupKey(spend, key));
            const found = near && findIn(near, spend);
            if (found) return found;
        }
        return undefined;
    };
}

export function planSpend(rows: SpendRow[], saved: SavedSpend[]): SpendPlan {
    const refused: SpendPlan["refused"] = [];
    const refuseAll = (numbers: number[], reason: string) => { for (const row of numbers) refused.push({ row, reason }); };

    const merged = new Map<string, { rows: number[]; spend: Spend }>();
    for (const row of rows) {
        if ("reason" in row) {
            refused.push({ row: row.row, reason: row.reason });
            continue;
        }
        const key = spendKey(row.spend);
        const same = merged.get(key);
        if (same) {
            same.rows.push(row.row);
            same.spend.amount += row.spend.amount;
        } else {
            merged.set(key, { rows: [row.row], spend: { ...row.spend } });
        }
    }

    const savedByKey = new Map(saved.map((entry) => [spendKey(entry), entry]));
    const savedClash = clashFinder(saved, (entry) => entry);
    const candidates: SpendLine[] = [];
    for (const [key, { rows: numbers, spend }] of merged) {
        const same = savedByKey.get(key);
        const clash = same ? undefined : savedClash(spend);
        if (!fitsColumn(spend.amount)) {
            refuseAll(numbers, `Rows ${numbers.slice(0, -1).join(", ")} and ${numbers.at(-1)} are the same entry. Added together, the amount is too large.`);
        } else if (clash) {
            refuseAll(numbers, clashText(clash));
        } else if (same) {
            candidates.push({ rows: numbers, spend, outcome: same.amount === spend.amount ? "unchanged" : "replace", savedId: same.id, previousAmount: same.amount });
        } else {
            candidates.push({ rows: numbers, spend, outcome: "add" });
        }
    }

    // Both rows are refused: which of them is right is not ours to guess, and the order of a file should not decide it.
    const fileClash = clashFinder(candidates, (line) => line.spend);
    const lines = candidates.filter((line) => {
        const clash = fileClash(line.spend);
        if (clash) refuseAll(line.rows, `Overlaps row ${clash.rows[0]} (${describeSpend(clash.spend)}). ${TWICE}`);
        return !clash;
    });
    return { lines, refused: refused.sort((a, b) => a.row - b.row) };
}
