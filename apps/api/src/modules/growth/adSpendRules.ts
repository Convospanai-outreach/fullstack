// Ad spend rules (docs/product/METRICS.md): reading an entry, how much of it falls in a period, and which entries would
// count the same money twice. No database here.
import { localDate, localDayRange } from "@/modules/inbox/localDay";
import { CHANNELS, type ChannelKey } from "./channels";
import type { Period } from "./period";

const DAY_MS = 24 * 60 * 60 * 1000;
const MAX_AMOUNT = 2_147_483_647; // AdSpend.amount is a Postgres integer
const MAX_NAME = 500;

/** Channels a person can enter spend for. */
export const SPEND_CHANNELS = CHANNELS.filter(({ key }) => key !== "other" && key !== "not_recorded").map(({ key, label }) => ({ key, label }));

/** Only currencies with two decimals: amounts are shown by dividing by 100 everywhere in the app. */
export const SPEND_CURRENCIES = [
    "INR", "USD", "EUR", "GBP", "AED", "AUD", "BDT", "BRL", "CAD", "CHF", "CNY", "CZK", "DKK", "EGP", "HKD", "ILS", "KES", "LKR", "MXN",
    "MYR", "NGN", "NOK", "NPR", "NZD", "PHP", "PLN", "QAR", "RON", "SAR", "SEK", "SGD", "THB", "TRY", "TWD", "ZAR",
];

/** Whole India days, both included, as YYYY-MM-DD. `amount` is in the currency's smallest unit, like Order.amount. */
export type Spend = { channel: ChannelKey; campaignName: string; startDate: string; endDate: string; amount: number; currency: string };
export type SpendInput = Record<keyof Spend, string>;

/** Campaign names are matched ignoring case and outer spaces. */
export const campaignKey = (name: string) => name.trim().toLowerCase();

/** Entries with the same key are the same spend entered again. */
export const spendKey = (spend: Spend) =>
    JSON.stringify([spend.channel, spend.currency, spend.startDate, spend.endDate, campaignKey(spend.campaignName)]);

/** True when both would count the same money: a campaign twice, or a total and one of its campaigns. */
export function clashes(a: Spend, b: Spend): boolean {
    if (a.channel !== b.channel || a.currency !== b.currency) return false;
    if (a.startDate > b.endDate || b.startDate > a.endDate) return false;
    const [nameA, nameB] = [campaignKey(a.campaignName), campaignKey(b.campaignName)];
    if (nameA === nameB) return a.startDate !== b.startDate || a.endDate !== b.endDate;
    return nameA === "" || nameB === "";
}

// Moves a period to India's clock, so a date's midnight is that date at 00:00 UTC. India has no summer time.
function onIndiaClock({ from, to }: Period) {
    const offset = localDate(from).getTime() - localDayRange(from).start.getTime();
    return { from: from.getTime() + offset, to: to.getTime() + offset };
}

/** The part of the entries that falls in the period, by time. `isPart`: an entry also covers time outside the period. */
export function shareOf(entries: Spend[], period: Period): { amount: number; isPart: boolean } {
    const { from, to } = onIndiaClock(period);
    let amount = 0;
    let isPart = false;
    for (const entry of entries) {
        const start = Date.parse(entry.startDate);
        const end = Date.parse(entry.endDate) + DAY_MS;
        const inside = Math.min(end, to) - Math.max(start, from);
        if (inside <= 0) continue;
        amount += (entry.amount * inside) / (end - start);
        if (inside < end - start) isPart = true;
    }
    return { amount: Math.round(amount), isPart };
}

function dayNumbers(period: Period) {
    const { from, to } = onIndiaClock(period);
    return { first: Math.floor(from / DAY_MS), last: Math.ceil(to / DAY_MS) - 1 };
}

/** India dates the period touches. */
export function daysIn(period: Period): number {
    const { first, last } = dayNumbers(period);
    return last - first + 1;
}

/** How many of those dates have spend entered. */
export function coveredDays(entries: Spend[], period: Period): number {
    const { first, last } = dayNumbers(period);
    const covered = new Set<number>();
    for (const entry of entries) {
        const end = Math.min(last, Date.parse(entry.endDate) / DAY_MS);
        for (let day = Math.max(first, Date.parse(entry.startDate) / DAY_MS); day <= end; day++) covered.add(day);
    }
    return covered.size;
}

type Read<T> = { ok: true; value: T } | { ok: false; reason: string };
const refuse = (reason: string) => ({ ok: false as const, reason });

function readDate(text: string, name: "start" | "end"): Read<string> {
    const value = text.trim();
    if (!value) return refuse(`There is no ${name} date.`);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) {
        return refuse(`The ${name} date "${value}" must be written as YYYY-MM-DD, such as 2026-12-31. Other forms can be read two ways.`);
    }
    const date = new Date(`${value}T00:00:00Z`);
    // Postgres has no year 0.
    if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== value || value.startsWith("0000")) {
        return refuse(`The ${name} date "${value}" does not exist.`);
    }
    return { ok: true, value };
}

// Commas only as thousands separators, 1,234,567 or 1,23,45,678, so "12,34" and "1.234,50" are refused and not guessed.
const AMOUNT = /^(\d+|\d{1,3}(?:,\d{3})+|\d{1,2}(?:,\d{2})*,\d{3})(?:\.(\d{1,2}))?$/;

function readAmount(text: string): Read<number> {
    const value = text.trim();
    if (!value) return refuse("There is no amount.");
    if (/^-\s*\d/.test(value)) return refuse("The amount can't be negative.");
    const match = AMOUNT.exec(value);
    if (!match) return refuse(`"${value}" is not an amount we can read. Write it like 1234.50 or 1,234.50.`);
    const amount = Number(match[1]!.replace(/,/g, "") + (match[2] ?? "").padEnd(2, "0"));
    if (amount === 0) return refuse("The amount must be more than zero.");
    if (!fitsColumn(amount)) return refuse(TOO_LARGE);
    return { ok: true, value: amount };
}

export const fitsColumn = (amount: number) => amount <= MAX_AMOUNT;
export const TOO_LARGE = "The amount is too large. The most one entry can hold is 21,474,836.47.";

/** Reads an entry as a person typed it or as a file holds it. The form, the CSV preview and every save go through here. */
export function readSpend(input: SpendInput): { ok: true; spend: Spend } | { ok: false; reason: string } {
    const wanted = input.channel.trim().toLowerCase();
    const channel = SPEND_CHANNELS.find(({ key, label }) => key === wanted || label.toLowerCase() === wanted);
    if (!wanted) return refuse("There is no channel.");
    if (!channel) return refuse(`"${input.channel.trim()}" is not a channel you can add spend to.`);

    const campaignName = input.campaignName.trim();
    if (campaignName.length > MAX_NAME) return refuse(`The campaign name is too long. Use at most ${MAX_NAME} characters.`);
    if (campaignName.includes("\0")) return refuse("The campaign name has a character we can't save.");

    const startDate = readDate(input.startDate, "start");
    if (!startDate.ok) return startDate;
    const endDate = readDate(input.endDate, "end");
    if (!endDate.ok) return endDate;
    if (endDate.value < startDate.value) return refuse("The end date is before the start date.");

    const amount = readAmount(input.amount);
    if (!amount.ok) return amount;

    const currency = input.currency.trim().toUpperCase();
    if (!currency) return refuse("There is no currency.");
    if (!SPEND_CURRENCIES.includes(currency)) return refuse(`"${input.currency.trim()}" is not a currency we can take yet.`);

    return { ok: true, spend: { channel: channel.key, campaignName, startDate: startDate.value, endDate: endDate.value, amount: amount.value, currency } };
}
