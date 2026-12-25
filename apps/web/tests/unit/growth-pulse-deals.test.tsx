// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GrowthPulse } from "../../src/components/analytics/GrowthPulse";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const numbers = { leads: 1, replies: 1, meetings: 0, won: 0 };
const PULSE = {
    weekStart: "2026-12-14", thisWeekStart: "2026-12-21", soFar: false, isNewTeam: false,
    period: { from: "2026-12-13T18:30:00.000Z", to: "2026-12-20T18:30:00.000Z" },
    previousPeriod: { from: "2026-12-06T18:30:00.000Z", to: "2026-12-13T18:30:00.000Z" },
    headline: "One sentence.", numbers: { current: numbers, previous: numbers },
    funnel: [{ key: "leads", label: "New leads", count: 0, percent: null, usualPercent: null, losesMost: false }],
    channels: [], actions: [], notSeen: ["Something."],
};
const CLOSED = {
    from: "2026-09-20T18:30:00.000Z", to: "2026-12-20T18:30:00.000Z", won: 12, lost: 18, winRate: 40, medianDaysToWin: 23.4,
    reasons: [{ key: "PRICE", label: "Price", count: 9 }, { key: "OTHER", label: "Other", count: 2 }, { key: "NOT_GIVEN", label: "Not given", count: 7 }],
    undated: { won: 0, lost: 0 },
};
const deal = (id: string, days: number, value: number | null) => ({ id, name: `Lead ${id}`, days, value });
const STALLED = { count: 7, value: 13900.5, withoutValue: 2, longest: [deal("a", 60, 5000), deal("b", 41, null), deal("c", 30, 900), deal("d", 20, 100), deal("e", 14, 1)] };
const NONE = { count: 0, value: 0, withoutValue: 0, longest: [] };

let container: HTMLDivElement;
let root: Root;
let shows = 0;

const show = async (deals?: unknown) => {
    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: true, status: 200, json: async () => (deals === undefined ? PULSE : { ...PULSE, deals }) }) as Response));
    await act(async () => { root.render(<GrowthPulse key={shows++} />); });
    return Array.from(container.querySelectorAll("section")).find((item) => item.querySelector("h2")?.textContent === "Deals")!;
};
const facts = (section: Element) => Object.fromEntries(Array.from(section.querySelectorAll("dl > div")).map((item) => [item.querySelector("dt")!.textContent, Array.from(item.querySelectorAll("dd")).map((value) => value.textContent)]));

beforeEach(() => {
    container = document.body.appendChild(document.createElement("div"));
    root = createRoot(container);
});
afterEach(async () => {
    await act(async () => { root.unmount(); });
    container.remove();
    vi.unstubAllGlobals();
});

describe("closed deals on the Growth Pulse page", () => {
    it("says what a deal is and which weeks it covers", async () => {
        const text = (await show({ closed: CLOSED, stalled: STALLED })).textContent!;
        expect(text).toContain("A deal is a lead that became hot, has a meeting or was won.");
        expect(text).toMatch(/21 Sept? to 20 Dec, India time\./); // the short month depends on the runtime
    });

    it("shows won, lost, the win rate and the median time to a win", async () => {
        expect(facts(await show({ closed: CLOSED, stalled: STALLED }))).toEqual({
            Won: ["12"], Lost: ["18"], "Win rate": ["40%", "Of deals won or lost"], "Median time to win": ["23 days", "From new lead to won"],
        });
    });

    it("gives no rate and no median with too few deals, and says from when", async () => {
        const section = await show({ closed: { ...CLOSED, won: 3, lost: 4, winRate: null, medianDaysToWin: null }, stalled: NONE });
        expect(facts(section)).toMatchObject({
            "Win rate": ["Not enough data", "Shown from 20 closed deals"], "Median time to win": ["Not enough data", "Shown from 5 wins"],
        });
        expect(section.textContent).not.toContain("%");
    });

    it.each([[0.4, "Under 1 day"], [1.2, "1 day"], [1.5, "2 days"]])("writes a median of %s days as %s", async (medianDaysToWin, text) => {
        expect(facts(await show({ closed: { ...CLOSED, medianDaysToWin }, stalled: NONE }))["Median time to win"]![0]).toBe(text);
    });

    it("lists why deals were lost as counts, in the order it is sent", async () => {
        const table = (await show({ closed: CLOSED, stalled: STALLED })).querySelector("table")!;
        expect(Array.from(table.querySelectorAll("tr")).map((row) => Array.from(row.children).map((cell) => cell.textContent))).toEqual([
            ["Why deals were lost", "Deals"], ["Price", "9"], ["Other", "2"], ["Not given", "7"],
        ]);
        expect((await show({ closed: { ...CLOSED, lost: 0, reasons: [] }, stalled: NONE })).querySelector("table")).toBeNull();
    });

    it("says how many wins and losses have no date, only when there are any", async () => {
        const left = async (won: number, lost: number) => (await show({ closed: { ...CLOSED, undated: { won, lost } }, stalled: NONE })).textContent!;
        expect(await left(2, 1)).toContain("Left out: 2 wins and 1 loss with no date.");
        expect(await left(1, 0)).toContain("Left out: 1 win with no date.");
        expect(await left(0, 3)).toContain("Left out: 3 losses with no date.");
        expect(await left(0, 0)).not.toContain("Left out: ");
    });

    it("shows one sentence and one link when nothing was closed, and still the undated ones", async () => {
        const section = await show({ closed: { ...CLOSED, won: 0, lost: 0, winRate: null, medianDaysToWin: null, reasons: [], undated: { won: 0, lost: 1 } }, stalled: NONE });
        expect(section.querySelector("dl")).toBeNull();
        expect(section.textContent).toContain("No deals were won or lost in these weeks.");
        expect(section.textContent).toContain("Left out: 1 loss with no date.");
        expect(Array.from(section.querySelectorAll("a")).map((link) => link.getAttribute("href"))).toEqual(["/pipeline"]);
    });

    it("shows the numbers when every closed deal was lost", async () => {
        const section = await show({ closed: { ...CLOSED, won: 0, lost: 25, winRate: 0, medianDaysToWin: null }, stalled: NONE });
        expect(facts(section)).toMatchObject({ Won: ["0"], Lost: ["25"], "Win rate": ["0%", "Of deals won or lost"] });
    });

    it("says so when the week shown is from before the first lead", async () => {
        const section = await show({ closed: null, stalled: null });
        expect(section.textContent).toContain("This week is from before your first lead");
        expect(section.querySelector("dl")).toBeNull();
    });
});

describe("stalled deals on the Growth Pulse page", () => {
    it("says how many, their value, how many have none, and links the ones that wait longest", async () => {
        const section = await show({ closed: CLOSED, stalled: STALLED });
        expect(section.textContent).toContain("7 deals are stalled, with a deal value of 13,900.5 together. 2 of them have no value entered.");
        expect(section.textContent).toContain("The five that wait longest");
        expect(section.textContent).toContain("no currency and is not money received");
        expect(section.textContent).not.toMatch(/revenue|\$/i);
        expect(Array.from(section.querySelectorAll("ol li")).map((item) => [item.querySelector("a")!.getAttribute("href"), item.textContent])).toEqual([
            ["/leads/a", "Lead a60 days in its stage5,000"], ["/leads/b", "Lead b41 days in its stageNo value entered"], ["/leads/c", "Lead c30 days in its stage900"],
            ["/leads/d", "Lead d20 days in its stage100"], ["/leads/e", "Lead e14 days in its stage1"],
        ]);
    });

    it("reads right for one deal, and when none has a value", async () => {
        const one = async (over: object) => (await show({ closed: CLOSED, stalled: { ...STALLED, count: 1, withoutValue: 0, value: 500, longest: [deal("a", 60, 500)], ...over } })).textContent!;
        const valued = await one({});
        expect(valued).toContain("1 deal is stalled, with a deal value of 500.");
        expect(valued).not.toContain("The five");
        expect(await one({ value: 0, withoutValue: 1 })).toContain("1 deal is stalled. It has no value entered.");
        expect(await one({ count: 3, value: 0, withoutValue: 3 })).toContain("3 deals are stalled. None of them has a value entered.");
        expect(await one({ count: 3, value: 900, withoutValue: 1 })).toContain("together. 1 of them has no value entered.");
    });

    it("says that none are, without a table or a zero", async () => {
        const section = await show({ closed: CLOSED, stalled: NONE });
        expect(section.textContent).toContain("No deals are stalled.");
        expect(section.querySelector("ol")).toBeNull();
    });

    it("is left out for an older week, with the reason", async () => {
        const section = await show({ closed: CLOSED, stalled: null });
        expect(section.textContent).toContain("shown only for the last full week and the week so far");
        expect(section.textContent).not.toContain("No deals are stalled");
    });
});

it("leaves the section out when the API is older and does not send it", async () => {
    expect(await show()).toBeUndefined();
    expect(container.textContent).toContain("One sentence.");
});
