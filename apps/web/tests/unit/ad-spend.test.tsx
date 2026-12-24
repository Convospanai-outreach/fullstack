// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { confirmAction, toast } = vi.hoisted(() => ({ confirmAction: vi.fn(), toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock("@/components/ui/confirmAction", () => ({ confirmAction }));
vi.mock("sonner", () => ({ toast }));

import { AdSpend } from "../../src/components/analytics/AdSpend";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const PERIOD = { from: "2026-12-13T18:30:00.000Z", to: "2026-12-20T18:30:00.000Z" };
type Over = Record<string, unknown>;
const cost = (over: Over = {}) => ({ spend: 700_000, isPart: false, coveredDays: 7, days: 7, leads: 5, meetings: 1, costPerLead: 140_000, costPerMeeting: 700_000, ...over });
const NONE = { spend: null, coveredDays: 0, costPerLead: null, costPerMeeting: null };
const line = (over: Over = {}) => ({ channel: "meta_ads", label: "Facebook and Instagram ads", currency: "INR", current: cost(), previous: cost({ spend: 500_000, costPerLead: 100_000, costPerMeeting: 500_000 }), ...over });
const report = (over: Over = {}) => ({
    period: PERIOD, previousPeriod: PERIOD, hasSpend: true, canEdit: true, lines: [line()], campaigns: null,
    channels: [{ key: "meta_ads", label: "Facebook and Instagram ads" }, { key: "linkedin", label: "LinkedIn and browser extension" }], currencies: ["INR", "USD"], ...over,
});
const ENTRY = { id: "e1", channel: "meta_ads", campaignName: "Diwali", startDate: "2026-12-01", endDate: "2026-12-31", amount: 3_100_050, currency: "INR", entry: "CSV" };

type Call = { url: string; method: string; body: any };
type Reply = { status?: number; body: unknown };
let container: HTMLDivElement;
let root: Root;
let calls: Call[];
let replies: Record<string, Reply | ((call: Call) => Reply | Promise<Reply>)>;

const flush = async () => { for (let i = 0; i < 6; i++) await act(async () => { await Promise.resolve(); }); };
const show = async () => { await act(async () => { root.render(<AdSpend period={PERIOD} />); }); await flush(); return container.textContent ?? ""; };
const button = (name: string) => Array.from(container.querySelectorAll("button")).find((item) => item.textContent === name)!;
const click = async (name: string) => { await act(async () => { button(name).click(); }); await flush(); };
const field = (label: string) => Array.from(container.querySelectorAll("label")).find((item) => item.textContent?.startsWith(label))!.querySelector<HTMLInputElement | HTMLSelectElement>("input,select")!;
const type = async (label: string, value: string) => {
    const element = field(label);
    const proto = element instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
    await act(async () => {
        Object.getOwnPropertyDescriptor(proto, "value")!.set!.call(element, value);
        element.dispatchEvent(new Event(element instanceof HTMLSelectElement ? "change" : "input", { bubbles: true }));
    });
};
const choose = async (csv: string) => {
    const input = container.querySelector<HTMLInputElement>("input[type=file]")!;
    Object.defineProperty(input, "files", { configurable: true, value: [{ name: "spend.csv", text: async () => csv }] });
    await act(async () => { input.dispatchEvent(new Event("change", { bubbles: true })); });
    await flush();
};
const cells = (label: string) => {
    const row = Array.from(container.querySelectorAll("tr")).find((tr) => tr.querySelector("th[scope=row]")?.textContent?.includes(label));
    return row ? Array.from(row.children).map((cell) => cell.textContent) : null;
};
const sent = (method: string) => calls.filter((call) => call.method === method);

beforeEach(() => {
    calls = [];
    replies = { "GET /analytics/ad-spend": { body: report() } };
    vi.clearAllMocks();
    vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
        const call = { url, method: init?.method ?? "GET", body: init?.body ? JSON.parse(String(init.body)) : null };
        calls.push(call);
        const reply = replies[`${call.method} ${url.replace("/api/proxy", "").split("?")[0]}`];
        const { status = 200, body } = typeof reply === "function" ? await reply(call) : reply ?? { status: 404, body: { error: "Not Found" } };
        return { ok: status < 400, status, json: async () => body } as Response;
    }));
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
});
afterEach(async () => {
    await act(async () => { root.unmount(); });
    container.remove();
    vi.unstubAllGlobals();
});

describe("Ad spend on the Channels page", () => {
    it("says that it is loading", async () => {
        replies["GET /analytics/ad-spend"] = () => new Promise<Reply>(() => {});
        await show();
        expect(container.querySelector("[role=status]")!.textContent).toBe("Loading ad spend");
    });

    it("lets a keyboard user scroll both cost tables", async () => {
        const campaigns = { rows: [{ campaignName: "Diwali", currency: "INR", spend: 700_000, isPart: false, leads: 2, costPerLead: 350_000 }], leads: 5, leadsWithoutCampaign: 2, leadsWithoutSpend: 1 };
        replies["GET /analytics/ad-spend"] = { body: report({ campaigns }) };
        await show();
        const tables = Array.from(container.querySelectorAll("table")).map(({ parentElement }) => parentElement!);
        expect(tables.map((box) => [box.getAttribute("role"), box.tabIndex, box.getAttribute("aria-label")])).toEqual([
            ["region", 0, "Cost by channel"], ["region", 0, "Cost by campaign"],
        ]);
    });

    it("names the entry on its Edit and Delete buttons", async () => {
        replies["GET /analytics/ad-spend/entries"] = { body: { entries: [ENTRY], total: 1 } };
        await show();
        await click("See all entries");
        const entry = "31,000.5 INR for Facebook and Instagram ads, Diwali, 1 Dec 2026 to 31 Dec 2026";
        expect(button("Edit").getAttribute("aria-label")).toBe(`Edit ${entry}`);
        expect(button("Delete").getAttribute("aria-label")).toBe(`Delete ${entry}`);
    });

    it("can check a file again when the first check got no answer, but not when the file is wrong", async () => {
        let status = 503;
        replies["POST /analytics/ad-spend/import"] = () => status === 200
            ? { body: { needs: [], lines: [], refused: [{ row: 2, reason: "There is no amount." }], saved: false } }
            : { status, body: { error: "The file has no rows." } };
        await show();
        await click("Add ad spend");
        await click("Import a CSV file instead");
        await choose("a,b");
        status = 200;
        await click("Check the file");
        expect(container.textContent).toContain("There is no amount.");
        expect(button("Check the file")).toBeUndefined();
        status = 400;
        await choose("a,b");
        expect(container.textContent).toContain("The file has no rows.");
        expect(button("Check the file")).toBeUndefined();
        replies["POST /analytics/ad-spend/import"] = { status: 413, body: null };
        await choose("a,b");
        expect(container.textContent).toContain("The file is too large.");
        expect(button("Check the file")).toBeUndefined();
    });

    it("asks for the dates the page shows", async () => {
        await show();
        expect(new URLSearchParams(calls[0]!.url.split("?")[1]).get("from")).toBe(PERIOD.from);
        expect(new URLSearchParams(calls[0]!.url.split("?")[1]).get("to")).toBe(PERIOD.to);
    });

    it("shows a team with no spend one line and one button, and no table", async () => {
        replies["GET /analytics/ad-spend"] = { body: report({ hasSpend: false, lines: [] }) };
        const text = await show();
        expect(text).toBe("No ad spend entered yet. Add it to see what a new lead and a meeting cost.Add ad spend");
        expect(container.querySelector("table")).toBeNull();
        await click("Add ad spend");
        expect(field("Channel")).toBeTruthy();
    });

    it("shows cost beside the spend and the leads, each against the period before", async () => {
        await show();
        expect(cells("Facebook")).toEqual([
            "Facebook and Instagram ads", "7,000 INRup from 5,000 INR", "5same as before", "1,400 INRup from 1,000 INR", "1same as before", "7,000 INRup from 5,000 INR",
        ]);
    });

    it("says there was no spend before, never up from 0", async () => {
        replies["GET /analytics/ad-spend"] = { body: report({ lines: [line({ previous: cost(NONE) })] }) };
        const text = await show();
        expect(cells("Facebook")![1]).toBe("7,000 INRNo spend entered before");
        expect(cells("Facebook")![3]).toBe("1,400 INRnot available before");
        expect(text).not.toContain("from 0");
    });

    it("says not available, not zero, when there is nothing to divide by or no spend now", async () => {
        replies["GET /analytics/ad-spend"] = { body: report({ lines: [line({ current: cost({ leads: 0, meetings: 0, costPerLead: null, costPerMeeting: null }) }), line({ channel: "linkedin", label: "LinkedIn", current: cost(NONE) })] }) };
        await show();
        expect(cells("Facebook")![3]).toBe("Not available1,000 INR before");
        expect(cells("LinkedIn")!.slice(1, 4)).toEqual(["No spend entered5,000 INR before", "5same as before", "Not available1,000 INR before"]);
    });

    it("says how many days the spend covers, and when it is a share", async () => {
        replies["GET /analytics/ad-spend"] = { body: report({ lines: [line({ current: cost({ isPart: true, coveredDays: 3 }), previous: cost({ coveredDays: 2 }) })] }) };
        const text = await show();
        expect(cells("Facebook")![1]).toBe("7,000 INRsame as beforeShare of longer entriesCovers 3 of 7 daysBefore: 2 of 7 days");
        expect(text).toContain("split evenly by day");
    });

    it("says when only the figure before is a share", async () => {
        replies["GET /analytics/ad-spend"] = { body: report({ lines: [line({ previous: cost({ spend: 500_000, isPart: true }) })] }) };
        const text = await show();
        expect(cells("Facebook")![1]).toBe("7,000 INRup from 5,000 INRBefore: share of longer entries");
        expect(text).toContain("split evenly by day");
    });

    it("keeps two currencies on two lines, and says each cost is only a part", async () => {
        replies["GET /analytics/ad-spend"] = { body: report({ lines: [line(), line({ currency: "USD", current: cost({ spend: 5_000, costPerLead: 1_000 }) })] }) };
        const text = await show();
        expect(container.querySelectorAll("tbody tr")).toHaveLength(2);
        expect(text).toContain("50 USD");
        expect(text).toContain("Facebook and Instagram ads has spend in more than one currency.");
        expect(text).not.toContain("+");
    });

    it("shows campaign cost with the leads that carry no campaign", async () => {
        replies["GET /analytics/ad-spend"] = { body: report({ campaigns: { rows: [{ campaignName: "Diwali", currency: "INR", spend: 700_000, isPart: false, leads: 2, costPerLead: 350_000 }], leads: 5, leadsWithoutCampaign: 2, leadsWithoutSpend: 1 } }) };
        const text = await show();
        expect(cells("Diwali")).toEqual(["Diwali", "7,000 INR", "2", "3,500 INR"]);
        expect(text).toContain("2 of the 5 new leads from these ads carry no campaign name");
        expect(text).toContain("1 lead names a campaign with no spend entered for these dates");
    });

    it.each([
        [{ rows: [], leads: 5, leadsWithoutCampaign: 0, leadsWithoutSpend: 5 }, "Cost by campaign is not available: the spend entered for these dates has no campaign names."],
        [{ rows: [{ campaignName: "Diwali", currency: "INR", spend: 1, isPart: false, leads: 0, costPerLead: null }], leads: 5, leadsWithoutCampaign: 5, leadsWithoutSpend: 0 }, "Cost by campaign is not available: none of the 5 new leads from these ads carry a campaign name."],
        [null, "Cost by campaign is only available for Facebook and Instagram ads."],
    ])("says when campaign cost is not available", async (campaigns, expected) => {
        replies["GET /analytics/ad-spend"] = { body: report({ campaigns }) };
        expect(await show()).toContain(expected);
        expect(cells("Diwali")).toBeNull();
    });

    it("has its own error with Retry", async () => {
        replies["GET /analytics/ad-spend"] = { status: 404, body: { error: "Not Found" } };
        expect(await show()).toBe("Could not load ad spend.This is usually temporary.Retry");
        replies["GET /analytics/ad-spend"] = { body: report() };
        await click("Retry");
        expect(container.querySelector("[role=alert]")).toBeNull();
        expect(cells("Facebook")).not.toBeNull();
    });

    it("changes nothing on the page once its request was cancelled", async () => {
        for (const settle of ["answer", "fail"] as const) {
            let finish: () => void = () => {};
            replies["GET /analytics/ad-spend"] = () => new Promise((resolve, reject) => { finish = () => (settle === "answer" ? resolve({ body: report({ hasSpend: false }) }) : reject(new Error("Aborted"))); });
            await show();
            const first = finish;
            replies["GET /analytics/ad-spend"] = { body: report() };
            await act(async () => { root.render(<AdSpend period={{ ...PERIOD, to: "2026-12-19T18:30:00.000Z" }} />); });
            await flush();
            await act(async () => { first(); });
            await flush();
            expect(cells("Facebook"), settle).not.toBeNull();
            expect(container.querySelector("[role=alert]"), settle).toBeNull();
        }
    });

    it("gives a viewer the numbers and the entries, and nothing to change them with", async () => {
        replies["GET /analytics/ad-spend"] = { body: report({ canEdit: false }) };
        replies["GET /analytics/ad-spend/entries"] = { body: { entries: [ENTRY], total: 1 } };
        await show();
        await click("See all entries");
        expect(container.textContent).toContain("1 Dec 2026 to 31 Dec 2026");
        for (const name of ["Add ad spend", "Edit", "Delete"]) expect(button(name)).toBeUndefined();
        replies["GET /analytics/ad-spend"] = { body: report({ canEdit: false, hasSpend: false }) };
        await act(async () => { root.unmount(); });
        root = createRoot(container);
        expect(await show()).toBe("No ad spend entered yet. A team member who can edit adds it here.");
    });
});

describe("adding ad spend", () => {
    const fill = async () => {
        await click("Add ad spend");
        await type("Channel", "meta_ads");
        await type("Campaign name", "Diwali");
        await type("Start date", "2026-12-01");
        await type("End date", "2026-12-31");
        await type("Amount", "1,234.50");
    };

    it("sends what was typed, then loads the costs again", async () => {
        replies["POST /analytics/ad-spend"] = { body: { outcome: "add" } };
        await show();
        await fill();
        await click("Save");
        expect(sent("POST")[0]!.body).toEqual({ channel: "meta_ads", campaignName: "Diwali", startDate: "2026-12-01", endDate: "2026-12-31", amount: "1,234.50", currency: "INR" });
        expect(sent("GET")).toHaveLength(2);
        expect(container.querySelector("form")).toBeNull();
        expect(toast.success).toHaveBeenCalledWith("Ad spend saved.");
    });

    it("shows why it was refused and keeps what was typed", async () => {
        replies["POST /analytics/ad-spend"] = { status: 409, body: { error: "Overlaps spend already saved: no campaign name, 1 Dec 2026 to 31 Dec 2026. The same money would count twice." } };
        await show();
        await fill();
        await click("Save");
        expect(container.querySelector("[role=alert]")!.textContent).toContain("Overlaps spend already saved");
        expect(field("Amount").value).toBe("1,234.50");
        expect(sent("GET")).toHaveLength(1);
    });

    it("asks before replacing a different amount", async () => {
        replies["POST /analytics/ad-spend"] = (call) => (call.body!.replaces === 50_000 ? { body: { outcome: "replace", previousAmount: 50_000 } } : { status: 409, body: { error: "x", code: "SPEND_EXISTS", previousAmount: 50_000, amount: 123_450 } });
        confirmAction.mockResolvedValueOnce(false).mockResolvedValueOnce(true);
        await show();
        await fill();
        await click("Save");
        expect(confirmAction).toHaveBeenCalledWith("500 INR is already saved for this campaign and these dates. Replace it with 1,234.5 INR?", "Replace");
        expect(sent("POST")).toHaveLength(1);
        expect(field("Amount").value).toBe("1,234.50");
        await click("Save");
        expect(sent("POST").at(-1)!.body).toMatchObject({ replaces: 50_000 });
        expect(toast.success).toHaveBeenCalledWith("Replaced 500 INR with 1,234.5 INR.");
    });

    it("asks again when someone saved another amount in the meantime", async () => {
        const exists = (previousAmount: number) => ({ status: 409, body: { error: "x", code: "SPEND_EXISTS", previousAmount, amount: 123_450 } });
        replies["POST /analytics/ad-spend"] = (call) => (call.body!.replaces === 90_000 ? { body: { outcome: "replace", previousAmount: 90_000 } } : exists(call.body!.replaces ? 90_000 : 50_000));
        confirmAction.mockResolvedValue(true);
        await show();
        await fill();
        await click("Save");
        expect(confirmAction.mock.calls.map(([question]) => question.split(" is ")[0])).toEqual(["500 INR", "900 INR"]);
        expect(toast.success).toHaveBeenCalledWith("Replaced 900 INR with 1,234.5 INR.");
    });
});

describe("importing a CSV", () => {
    const spend = { channel: "meta_ads", campaignName: "Diwali", startDate: "2026-12-01", endDate: "2026-12-31", amount: 70_000, currency: "INR" };
    const PLAN = {
        needs: [], saved: false, seen: "p1",
        lines: [
            { rows: [2, 5], spend, outcome: "add" },
            { rows: [3], spend: { ...spend, campaignName: "" }, outcome: "replace", previousAmount: 50_000 },
            { rows: [4], spend: { ...spend, campaignName: "New year" }, outcome: "unchanged", previousAmount: 70_000 },
        ],
        refused: [{ row: 6, reason: "There is no amount." }],
    };
    const open = async () => { await show(); await click("Add ad spend"); await click("Import a CSV file instead"); };

    it("shows every refused row, old and new amounts, and what was added together, before anything is saved", async () => {
        replies["POST /analytics/ad-spend/import"] = (call) => ({ body: { ...PLAN, saved: call.body!.seen === "p1" } });
        await open();
        await choose("the file");
        const text = container.textContent!;
        expect(sent("POST")).toEqual([expect.objectContaining({ body: { csv: "the file" } })]);
        expect(text).toContain("1 new, 1 replaced, 1 already saved, 1 refused.");
        expect(text).toContain("6There is no amount.");
        expect(text).toContain("Replaces 500 INR");
        expect(text).toContain("2, 5");
        expect(text).toContain("New, rows added together");
        expect(text).toContain("Already saved");
        await click("Save 2 entries");
        expect(sent("POST").at(-1)!.body).toEqual({ csv: "the file", seen: "p1" });
        expect(sent("GET")).toHaveLength(2);
        // What was refused stays readable after the save.
        expect(container.textContent).toContain("Saved: 1 new, 1 replaced, 1 already saved, 1 refused.");
        expect(container.textContent).toContain("There is no amount.");
        await click("Done");
        expect(container.querySelector("input[type=file]")).toBeNull();
    });

    it("keeps the result on the page when it is the team's first spend", async () => {
        replies["GET /analytics/ad-spend"] = { body: report({ hasSpend: false, lines: [] }) };
        replies["POST /analytics/ad-spend/import"] = (call) => ({ body: { ...PLAN, saved: call.body!.seen === "p1" } });
        await open();
        await choose("the file");
        replies["GET /analytics/ad-spend"] = { body: report() };
        await click("Save 2 entries");
        expect(cells("Facebook")).not.toBeNull();
        expect(container.textContent).toContain("There is no amount.");
    });

    it("asks for the channel and currency the file does not have", async () => {
        replies["POST /analytics/ad-spend/import"] = (call) => ({ body: call.body!.channel ? PLAN : { needs: ["channel", "currency"], lines: [], refused: [], saved: false } });
        await open();
        await choose("the file");
        expect(container.textContent).toContain("The file does not say the channel and currency. Choose them here.");
        await type("Channel", "linkedin");
        await type("Currency", "USD");
        await click("Check the file");
        expect(sent("POST").at(-1)!.body).toEqual({ csv: "the file", channel: "linkedin", currency: "USD" });
        await click("Save 2 entries");
        expect(sent("POST").at(-1)!.body).toEqual({ csv: "the file", channel: "linkedin", currency: "USD", seen: "p1" });
    });

    it("saves nothing and shows the rows again when the saved spend changed since the check", async () => {
        const CHANGED = { ...PLAN, seen: "p2", lines: [{ ...PLAN.lines[1], previousAmount: 90_000 }] };
        replies["POST /analytics/ad-spend/import"] = (call) => ({ body: !call.body!.seen ? PLAN : { ...CHANGED, saved: call.body!.seen === "p2" } });
        await open();
        await choose("the file");
        await click("Save 2 entries");
        expect(container.querySelector("[role=alert]")!.textContent).toContain("nothing was saved");
        expect(container.textContent).toContain("Replaces 900 INR");
        expect(sent("GET")).toHaveLength(1);
        await click("Save 1 entry");
        expect(sent("POST").at(-1)!.body.seen).toBe("p2");
        expect(container.textContent).toContain("Saved: ");
        expect(container.querySelector("[role=alert]")).toBeNull();
    });

    it("counts as saved when an earlier save went through and only its answer was lost", async () => {
        let saves = 0;
        const DONE = { ...PLAN, seen: "p2", lines: PLAN.lines.map((line) => ({ ...line, outcome: "unchanged" })) };
        replies["POST /analytics/ad-spend/import"] = (call) => !call.body!.seen ? { body: PLAN } : ++saves === 1 ? { status: 502, body: null } : { body: DONE };
        await open();
        await choose("the file");
        await click("Save 2 entries");
        expect(container.querySelector("[role=alert]")!.textContent).toContain("Could not save the file.");
        await click("Save 2 entries");
        expect(container.querySelector("[role=alert]")).toBeNull();
        expect(button("Done")).toBeTruthy();
        expect(sent("GET")).toHaveLength(2);
    });

    it("does not say saved when a new row was refused since the check and only old rows are left", async () => {
        const now = { ...PLAN, seen: "p2", lines: [PLAN.lines[2]], refused: [{ row: 2, reason: "Overlaps spend already saved." }] };
        replies["POST /analytics/ad-spend/import"] = (call) => ({ body: call.body!.seen ? now : { ...PLAN, lines: [PLAN.lines[0], PLAN.lines[2]] } });
        await open();
        await choose("the file");
        await click("Save 1 entry");
        expect(container.querySelector("[role=alert]")!.textContent).toContain("nothing was saved");
        expect(container.textContent).not.toContain("Saved: ");
        expect(button("Done")).toBeUndefined();
        expect(sent("GET")).toHaveLength(1);
    });

    it("does not say saved when another row took the place of the one that was approved", async () => {
        const now = { ...PLAN, seen: "p2", lines: [{ ...PLAN.lines[2], rows: [6] }], refused: [{ row: 2, reason: "Overlaps spend already saved." }] };
        replies["POST /analytics/ad-spend/import"] = (call) => ({ body: call.body!.seen ? now : { ...PLAN, lines: [PLAN.lines[0]] } });
        await open();
        await choose("the file");
        await click("Save 1 entry");
        expect(container.querySelector("[role=alert]")!.textContent).toContain("nothing was saved");
        expect(sent("GET")).toHaveLength(1);
    });

    it("holds the channel and currency still while the file is checked", async () => {
        let answer!: (reply: Reply) => void;
        replies["POST /analytics/ad-spend/import"] = (call) => call.body!.channel ? new Promise<Reply>((done) => { answer = done; }) : { body: { needs: ["channel"], lines: [], refused: [], saved: false } };
        await open();
        await choose("the file");
        await type("Channel", "linkedin");
        await click("Check the file");
        expect(field("Channel").matches(":disabled")).toBe(true);
        await act(async () => { answer({ body: PLAN }); });
        await flush();
        expect(field("Channel").matches(":disabled")).toBe(false);
    });

    it("has nothing to save when every row is refused or saved already", async () => {
        replies["POST /analytics/ad-spend/import"] = { body: { ...PLAN, lines: [PLAN.lines[2]] } };
        await open();
        await choose("the file");
        expect(container.textContent).toContain("There is nothing new to save in this file.");
        expect(Array.from(container.querySelectorAll("button")).some((item) => item.textContent?.startsWith("Save"))).toBe(false);
    });

    it("refuses a file that is too large before sending it, and shows the server's reason for one it can't read", async () => {
        await open();
        await choose("x".repeat(1_000_001));
        expect(sent("POST")).toHaveLength(0);
        expect(container.querySelector("[role=alert]")!.textContent).toBe("The file is too large. The most is about 1 MB, so split it and import the parts.");
        replies["POST /analytics/ad-spend/import"] = { status: 400, body: { error: "The file has no rows." } };
        await choose("");
        expect(container.querySelector("[role=alert]")!.textContent).toBe("The file has no rows.");
    });
});

describe("the entries", () => {
    beforeEach(() => { replies["GET /analytics/ad-spend/entries"] = { body: { entries: [ENTRY], total: 51 } }; });

    it("edits one in place", async () => {
        replies["PATCH /analytics/ad-spend/e1"] = { body: { saved: true } };
        await show();
        await click("See all entries");
        expect(container.textContent).toContain("31,000.5 INR");
        await click("Edit");
        expect(field("Amount").value).toBe("31000.50");
        await type("Amount", "10");
        await click("Save");
        expect(sent("PATCH")[0]!.body).toMatchObject({ campaignName: "Diwali", startDate: "2026-12-01", amount: "10" });
        expect(calls.filter(({ url }) => url.includes("/entries"))).toHaveLength(2);
    });

    it("asks before deleting", async () => {
        replies["DELETE /analytics/ad-spend/e1"] = { body: { deleted: true } };
        confirmAction.mockResolvedValueOnce(false).mockResolvedValueOnce(true);
        await show();
        await click("See all entries");
        await click("Delete");
        expect(confirmAction).toHaveBeenCalledWith("Delete 31,000.5 INR for Facebook and Instagram ads, Diwali, 1 Dec 2026 to 31 Dec 2026? This can't be undone.", "Delete");
        expect(sent("DELETE")).toHaveLength(0);
        await click("Delete");
        expect(sent("DELETE")).toHaveLength(1);
        expect(calls.filter(({ url }) => url.includes("/entries"))).toHaveLength(2);
    });

    it("loads more, and has its own Retry", async () => {
        await show();
        await click("See all entries");
        replies["GET /analytics/ad-spend/entries"] = { body: { entries: [{ ...ENTRY, id: "e2", campaignName: "Older" }], total: 51 } };
        await click("Show more");
        expect(calls.at(-1)!.url).toContain("skip=1");
        expect(container.textContent).toContain("Diwali");
        expect(container.textContent).toContain("Older");
        await click("Hide entries");
        replies["GET /analytics/ad-spend/entries"] = { status: 500, body: null };
        await click("See all entries");
        expect(container.textContent).toContain("Could not load the entries.");
        expect(button("Retry")).toBeTruthy();
    });
});
