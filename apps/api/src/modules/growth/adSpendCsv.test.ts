import { describe, expect, it } from "vitest";
import { readSpendCsv } from "./adSpendCsv";

const HEAD = "channel,campaign,start date,end date,amount,currency";
const rows = (csv: string, picked = {}) => {
    const file = readSpendCsv(csv, picked);
    if (file.problem || file.needs.length) throw new Error(file.problem ?? `needs ${file.needs}`);
    return file.rows.map((row) => ("spend" in row ? [row.row, row.spend.campaignName, row.spend.startDate, row.spend.endDate, row.spend.amount, row.spend.currency] : [row.row, row.reason]));
};

describe("readSpendCsv", () => {
    it("reads our own columns, in any order and with any capitals", () => {
        expect(rows(`${HEAD}\nmeta_ads,Diwali,2026-12-01,2026-12-31,"1,234.50",INR`)).toEqual([[2, "Diwali", "2026-12-01", "2026-12-31", 123_450, "INR"]]);
        expect(rows(`Currency;AMOUNT;End_Date;Start Date;Campaign Name;Channel\nusd;5;2026-12-02;2026-12-01;;LinkedIn and browser extension`))
            .toEqual([[2, "", "2026-12-01", "2026-12-02", 500, "USD"]]);
    });

    it("reads an Ads Manager export: the currency is in the amount header and the channel is picked", () => {
        const csv = '\ufeff"Reporting starts","Reporting ends","Campaign name","Campaign delivery",Results,"Amount spent (INR)",Starts,Ends\r\n'
            + "2026-12-01,2026-12-31,Diwali,active,12,5000.25,2026-10-01,Ongoing\r\n";
        expect(readSpendCsv(csv, {})).toMatchObject({ needs: ["channel"], rows: [] });
        expect(rows(csv, { channel: "meta_ads" })).toEqual([[2, "Diwali", "2026-12-01", "2026-12-31", 500_025, "INR"]]);
    });

    it("uses the day of a daily export", () => {
        expect(rows("Campaign name,Day,Reporting starts,Reporting ends,Amount spent (USD)\nA,2026-12-05,2026-12-01,2026-12-31,1", { channel: "meta_ads" }))
            .toEqual([[2, "A", "2026-12-05", "2026-12-05", 100, "USD"]]);
    });

    it("refuses an export's total row, which repeats its campaigns", () => {
        const csv = "Campaign name,Reporting starts,Reporting ends,Amount spent (INR)\n,2026-12-01,2026-12-31,300\nA,2026-12-01,2026-12-31,300";
        expect(rows(csv, { channel: "meta_ads" })).toEqual([
            [2, "This row has no campaign name, so it looks like the export's total. The campaigns are read one by one."],
            [3, "A", "2026-12-01", "2026-12-31", 30_000, "INR"],
        ]);
        // With no campaign named anywhere, the rows are the only spend there is.
        expect(rows("Reporting starts,Reporting ends,Amount spent (INR)\n2026-12-01,2026-12-31,300", { channel: "meta_ads" })).toEqual([[2, "", "2026-12-01", "2026-12-31", 30_000, "INR"]]);
    });

    it("asks for the channel and currency the file does not have, and does not use a pick over the file", () => {
        const csv = "campaign,start date,end date,amount\nA,2026-12-01,2026-12-31,5";
        expect(readSpendCsv(csv, {}).needs).toEqual(["channel", "currency"]);
        expect(readSpendCsv(csv, { channel: "linkedin" }).needs).toEqual(["currency"]);
        expect(rows(csv, { channel: "linkedin", currency: "EUR" })).toEqual([[2, "A", "2026-12-01", "2026-12-31", 500, "EUR"]]);
        expect(rows(`${HEAD}\nmeta_ads,A,2026-12-01,2026-12-31,5,`, { currency: "EUR" })).toEqual([[2, "There is no currency."]]);
    });

    it("numbers rows as a spreadsheet does, blank lines and line breaks inside a cell included", () => {
        expect(rows(`${HEAD}\nmeta_ads,"two\nlines",2026-12-01,2026-12-31,5,INR\n\n,,,,,\nmeta_ads,B,03/04/2026,2026-12-31,5,INR\n`)).toEqual([
            [2, "two\nlines", "2026-12-01", "2026-12-31", 500, "INR"],
            [5, 'The start date "03/04/2026" must be written as YYYY-MM-DD, such as 2026-12-31. Other forms can be read two ways.'],
        ]);
    });

    it("refuses a row pushed out of line by an unquoted comma, instead of reading 1,234.50 as 1", () => {
        const csv = "channel,campaign,start date,end date,currency,amount\nmeta_ads,A,2026-12-01,2026-12-31,INR,1,234.50\nmeta_ads,B,2026-12-01,2026-12-31,INR,2,,";
        expect(rows(csv)).toEqual([
            [2, "This row has more values than the file has columns. An amount with a comma needs quotes around it."],
            [3, "B", "2026-12-01", "2026-12-31", 200, "INR"],
        ]);
    });

    it("says what is wrong with a file it can't use", () => {
        expect(readSpendCsv("name,email\nA,a@b.c", {}).problem).toBe(
            "The file has no column for start date, end date or amount. Use the headers channel, campaign, start date, end date, amount and currency, or an Ads Manager export.");
        expect(readSpendCsv(`${HEAD}\n`, {}).problem).toBe("The file has no rows.");
        expect(readSpendCsv("", {}).problem).toBe("The file has no rows.");
        expect(readSpendCsv(`${HEAD}\nmeta_ads,"A,2026-12-01,2026-12-31,5,INR`, {}).problem).toBe("The file could not be read: a quote is opened and not closed properly.");
        const many = Array.from({ length: 5_001 }, (_, i) => `meta_ads,C${i},2026-12-01,2026-12-31,5,INR`).join("\n");
        expect(readSpendCsv(`${HEAD}\n${many}`, {}).problem).toBe("The file has 5,001 rows. The most is 5,000, so split it and import the parts.");
    });
});
