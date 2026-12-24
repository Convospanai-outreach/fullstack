import { describe, expect, it } from "vitest";
import { clashes, coveredDays, daysIn, readSpend, shareOf, spendKey, type Spend, type SpendInput } from "./adSpendRules";

// Midnight in India on a calendar date.
const india = (date: string, time = "00:00") => new Date(`${date}T${time}:00+05:30`);
const period = (from: string, to: string) => ({ from: india(from), to: india(to) });
const spend = (over: Partial<Spend> = {}): Spend =>
    ({ channel: "meta_ads", campaignName: "Diwali", startDate: "2026-12-01", endDate: "2026-12-31", amount: 3_100_000, currency: "INR", ...over });
const input = (over: Partial<SpendInput> = {}): SpendInput =>
    ({ channel: "meta_ads", campaignName: " Diwali ", startDate: "2026-12-01", endDate: "2026-12-31", amount: "31,000.00", currency: "inr", ...over });
const reason = (over: Partial<SpendInput>) => {
    const read = readSpend(input(over));
    return read.ok ? `accepted ${read.spend.amount}` : read.reason;
};

describe("shareOf", () => {
    it("gives a week its days of a monthly amount", () => {
        expect(shareOf([spend()], period("2026-12-14", "2026-12-21"))).toEqual({ amount: 700_000, isPart: true });
    });

    it("splits across a month end, each month at its own daily rate", () => {
        const december = spend();
        const january = spend({ startDate: "2027-01-01", endDate: "2027-01-31", amount: 6_200_000 });
        // Mon 28 Dec to Sun 3 Jan: four December days at 100,000 and three January days at 200,000.
        expect(shareOf([december, january], period("2026-12-28", "2027-01-04"))).toEqual({ amount: 1_000_000, isPart: true });
        // February has 28 days.
        const february = spend({ startDate: "2027-02-01", endDate: "2027-02-28", amount: 2_800 });
        expect(shareOf([february], period("2027-02-22", "2027-03-01")).amount).toBe(700);
    });

    it("counts this week so far up to the minute", () => {
        // Monday, Tuesday and half of Wednesday, at 100,000 a day.
        const soFar = { from: india("2026-12-21"), to: india("2026-12-23", "12:00") };
        expect(shareOf([spend()], soFar)).toEqual({ amount: 250_000, isPart: true });
    });

    it("counts whole entries whole, and rounds only the total", () => {
        const day = spend({ startDate: "2026-12-31", endDate: "2026-12-31", amount: 5_000 });
        expect(shareOf([day], period("2026-12-28", "2027-01-04"))).toEqual({ amount: 5_000, isPart: false });
        // Three entries of 100 over three days, one day each: 33.33 three times is 100, not 99.
        const thirds = ["A", "B", "C"].map((campaignName) => spend({ campaignName, startDate: "2026-12-01", endDate: "2026-12-03", amount: 100 }));
        expect(shareOf(thirds, period("2026-12-02", "2026-12-03")).amount).toBe(100);
    });

    it("gives nothing outside its dates, on either edge", () => {
        expect(shareOf([spend()], period("2026-11-24", "2026-12-01"))).toEqual({ amount: 0, isPart: false });
        expect(shareOf([spend()], period("2027-01-01", "2027-01-08"))).toEqual({ amount: 0, isPart: false });
    });

    it("gives two halves of a month the whole of it", () => {
        const [first, second] = [period("2026-12-01", "2026-12-12"), period("2026-12-12", "2027-01-01")].map((part) => shareOf([spend()], part).amount);
        expect(first! + second!).toBe(3_100_000);
    });
});

describe("coveredDays", () => {
    it("counts each India date once, however many campaigns ran on it", () => {
        const week = period("2026-12-14", "2026-12-21");
        expect(daysIn(week)).toBe(7);
        expect(coveredDays([spend({ startDate: "2026-12-10", endDate: "2026-12-15" }), spend({ campaignName: "Other", startDate: "2026-12-15", endDate: "2026-12-16" })], week)).toBe(3);
        expect(coveredDays([spend()], week)).toBe(7);
        expect(coveredDays([spend({ startDate: "2026-12-21", endDate: "2026-12-30" })], week)).toBe(0);
    });

    it("counts a day the period only partly touches", () => {
        const soFar = { from: india("2026-12-21"), to: india("2026-12-23", "12:00") };
        expect(daysIn(soFar)).toBe(3);
        expect(coveredDays([spend({ startDate: "2026-12-23", endDate: "2026-12-23" })], soFar)).toBe(1);
        // Thirty days back from midday touches 31 dates.
        expect(daysIn({ from: india("2026-11-23", "12:00"), to: india("2026-12-23", "12:00") })).toBe(31);
    });
});

describe("clashes", () => {
    const other = (over: Partial<Spend>) => spend({ startDate: "2026-12-15", endDate: "2027-01-15", ...over });

    it("refuses the same campaign on other dates that overlap, whatever its capitals", () => {
        expect(clashes(spend(), other({}))).toBe(true);
        expect(clashes(spend(), other({ campaignName: "DIWALI" }))).toBe(true);
    });

    it("refuses a total beside one of its campaigns, even on the same dates, in either order", () => {
        expect(clashes(spend(), other({ campaignName: "" }))).toBe(true);
        expect(clashes(spend({ campaignName: "" }), spend())).toBe(true);
    });

    it("refuses two totals on dates that overlap", () => {
        expect(clashes(spend({ campaignName: "" }), other({ campaignName: "" }))).toBe(true);
    });

    it("treats the shared last day as an overlap, and the day after as none", () => {
        expect(clashes(spend(), other({ startDate: "2026-12-31" }))).toBe(true);
        expect(clashes(spend(), other({ startDate: "2027-01-01" }))).toBe(false);
    });

    it("allows different named campaigns, channels and currencies together", () => {
        expect(clashes(spend(), other({ campaignName: "New year" }))).toBe(false);
        expect(clashes(spend(), other({ channel: "linkedin" }))).toBe(false);
        expect(clashes(spend(), other({ currency: "USD" }))).toBe(false);
    });

    it("does not call an entry a clash with itself: that is a repeat", () => {
        expect(clashes(spend(), spend({ campaignName: "diwali", amount: 5 }))).toBe(false);
        expect(spendKey(spend())).toBe(spendKey(spend({ campaignName: " diwali", amount: 5 })));
        expect(spendKey(spend())).not.toBe(spendKey(spend({ endDate: "2026-12-30" })));
    });
});

describe("readSpend", () => {
    it("reads a typed entry into the smallest unit", () => {
        expect(readSpend(input())).toEqual({ ok: true, spend: spend() });
        expect(readSpend(input({ channel: "facebook and instagram ADS", campaignName: "" }))).toEqual({ ok: true, spend: spend({ campaignName: "" }) });
    });

    it.each([["1234.5", 123_450], ["1,234.50", 123_450], ["1,23,456.50", 12_345_650], ["1,234,567", 123_456_700], ["0.01", 1], [" 12 ", 1_200], ["0.29", 29], ["21474836.47", 2_147_483_647]])(
        "accepts %s", (amount, expected) => expect(reason({ amount })).toBe(`accepted ${expected}`));

    it.each([
        ["", "There is no amount."],
        ["-5", "The amount can't be negative."],
        ["0", "The amount must be more than zero."],
        ["1.234,50", '"1.234,50" is not an amount we can read. Write it like 1234.50 or 1,234.50.'],
        ["12,34", '"12,34" is not an amount we can read. Write it like 1234.50 or 1,234.50.'],
        ["1.234", '"1.234" is not an amount we can read. Write it like 1234.50 or 1,234.50.'],
        ["₹500", '"₹500" is not an amount we can read. Write it like 1234.50 or 1,234.50.'],
        ["1e5", '"1e5" is not an amount we can read. Write it like 1234.50 or 1,234.50.'],
        ["21474836.48", "The amount is too large. The most one entry can hold is 21,474,836.47."],
        ["99999999999999999999", "The amount is too large. The most one entry can hold is 21,474,836.47."],
    ])("refuses the amount %j", (amount, expected) => expect(reason({ amount })).toBe(expected));

    it("refuses dates it would have to guess, and dates that do not exist", () => {
        expect(reason({ startDate: "03/04/2026" })).toBe('The start date "03/04/2026" must be written as YYYY-MM-DD, such as 2026-12-31. Other forms can be read two ways.');
        expect(reason({ endDate: "2026-02-30" })).toBe('The end date "2026-02-30" does not exist.');
        expect(reason({ startDate: "0000-01-01" })).toBe('The start date "0000-01-01" does not exist.');
        expect(reason({ startDate: "" })).toBe("There is no start date.");
        expect(reason({ startDate: "2026-12-31", endDate: "2026-12-01" })).toBe("The end date is before the start date.");
    });

    it("refuses channels nobody can spend on, and currencies it can't store", () => {
        for (const channel of ["not_recorded", "Other", "Billboards"]) expect(reason({ channel })).toBe(`"${channel}" is not a channel you can add spend to.`);
        expect(reason({ channel: "" })).toBe("There is no channel.");
        expect(reason({ currency: "" })).toBe("There is no currency.");
        expect(reason({ currency: "JPY" })).toBe('"JPY" is not a currency we can take yet.');
        expect(reason({ currency: "rupees" })).toBe('"rupees" is not a currency we can take yet.');
    });

    it("refuses a campaign name the database could not hold", () => {
        expect(reason({ campaignName: "x".repeat(501) })).toBe("The campaign name is too long. Use at most 500 characters.");
        expect(reason({ campaignName: "a\0b" })).toBe("The campaign name has a character we can't save.");
    });
});
