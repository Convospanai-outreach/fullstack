// Reads an ad spend CSV: our own columns, or the columns of an Ads Manager export. It only reads; adSpendPlan.ts decides
// what the rows do.
import Papa from "papaparse";
import { readSpend, type Spend, type SpendInput } from "./adSpendRules";

const MAX_ROWS = 5_000; // the same as the lead importer

/** `row` is the row number a spreadsheet shows: the headers are row 1. */
export type SpendRow = { row: number } & ({ spend: Spend } | { reason: string });
export type SpendFile = {
    rows: SpendRow[];
    /** Not in the file, so the person has to pick them. */
    needs: Array<"channel" | "currency">;
    /** Why the whole file can't be used. */
    problem?: string;
};

const HEADERS: Record<keyof SpendInput | "day", string[]> = {
    channel: ["channel"],
    campaignName: ["campaign", "campaign name"],
    // Ads Manager's own "Starts" and "Ends" are the campaign's schedule, not the dates of the money.
    startDate: ["start date", "reporting starts"],
    endDate: ["end date", "reporting ends"],
    amount: ["amount", "amount spent"],
    currency: ["currency"],
    day: ["day"],
};
const EXPORT_AMOUNT = /^amount spent(?: \(([a-z]{3})\))?$/;

export function readSpendCsv(csv: string, picked: { channel?: string | undefined; currency?: string | undefined }): SpendFile {
    const fail = (problem: string): SpendFile => ({ rows: [], needs: [], problem });
    // Blank lines are kept here, so the row numbers match the person's spreadsheet.
    const parsed = Papa.parse<string[]>(csv, { header: false, skipEmptyLines: false });
    if (parsed.errors.some(({ type }) => type === "Quotes")) return fail("The file could not be read: a quote is opened and not closed properly.");

    const headers = (parsed.data[0] ?? []).map((header) => header.trim().toLowerCase().replace(/[\s_]+/g, " "));
    const lines = parsed.data.slice(1).map((cells, i) => ({ row: i + 2, cells })).filter(({ cells }) => cells.some((cell) => cell.trim() !== ""));
    if (lines.length === 0) return fail("The file has no rows.");
    if (lines.length > MAX_ROWS) return fail(`The file has ${lines.length.toLocaleString("en-US")} rows. The most is 5,000, so split it and import the parts.`);

    const exportAmount = headers.findIndex((header) => EXPORT_AMOUNT.test(header));
    const headerCurrency = EXPORT_AMOUNT.exec(headers[exportAmount] ?? "")?.[1];
    const column = (name: keyof typeof HEADERS) => headers.findIndex((header) => HEADERS[name].includes(header));
    const day = column("day");
    const at = {
        channel: column("channel"),
        campaignName: column("campaignName"),
        startDate: day >= 0 ? day : column("startDate"),
        endDate: day >= 0 ? day : column("endDate"),
        amount: exportAmount >= 0 ? exportAmount : column("amount"),
        currency: column("currency"),
    };

    const missing = ([["startDate", "start date"], ["endDate", "end date"], ["amount", "amount"]] as const).filter(([key]) => at[key] < 0).map(([, name]) => name);
    if (missing.length > 0) {
        const names = missing.length > 1 ? `${missing.slice(0, -1).join(", ")} or ${missing.at(-1)}` : missing[0];
        return fail(`The file has no column for ${names}. Use the headers channel, campaign, start date, end date, amount and currency, or an Ads Manager export.`);
    }

    const channel = at.channel < 0 ? picked.channel : undefined;
    const currency = at.currency < 0 ? headerCurrency ?? picked.currency : undefined;
    const needs: SpendFile["needs"] = [];
    if (at.channel < 0 && !channel) needs.push("channel");
    if (at.currency < 0 && !currency) needs.push("currency");
    if (needs.length > 0) return { rows: [], needs };

    const namesCampaigns = lines.some(({ cells }) => cells[at.campaignName]?.trim());
    const rows = lines.map(({ row, cells }): SpendRow => {
        if (cells.slice(headers.length).some((cell) => cell.trim() !== "")) {
            return { row, reason: "This row has more values than the file has columns. An amount with a comma needs quotes around it." };
        }
        const cell = (index: number) => cells[index] ?? "";
        const campaignName = cell(at.campaignName);
        if (exportAmount >= 0 && namesCampaigns && !campaignName.trim()) {
            return { row, reason: "This row has no campaign name, so it looks like the export's total. The campaigns are read one by one." };
        }
        const read = readSpend({
            channel: channel ?? cell(at.channel),
            campaignName,
            startDate: cell(at.startDate),
            endDate: cell(at.endDate),
            amount: cell(at.amount),
            currency: currency ?? cell(at.currency),
        });
        return read.ok ? { row, spend: read.spend } : { row, reason: read.reason };
    });
    return { rows, needs: [] };
}
