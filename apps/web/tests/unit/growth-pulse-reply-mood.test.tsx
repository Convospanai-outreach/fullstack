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
const DAY_MS = 24 * 60 * 60 * 1000;
/** `ago` weeks before the week of Monday 14 December. */
const week = (ago: number, counts: number[], over: Record<string, unknown> = {}) => {
    const [interested, question, notInterested, askedToStop, notRead] = counts as [number, number, number, number, number];
    const from = Date.parse(PULSE.period.from) - ago * 7 * DAY_MS;
    return {
        from: new Date(from).toISOString(), to: new Date(from + 7 * DAY_MS).toISOString(), soFar: false,
        counts: { interested, question, notInterested, askedToStop, notRead },
        total: counts.reduce((sum, count) => sum + count, 0), away: 0, rates: null, ...over,
    };
};
const NONE = [0, 0, 0, 0, 0];
const EIGHT = [
    week(0, [10, 4, 20, 2, 4], { away: 3, rates: { interested: 25, question: 10, notInterested: 50, askedToStop: 5, notRead: 10 } }),
    week(1, [3, 1, 0, 0, 1], { away: 1 }),
    ...[2, 3, 4, 5, 6, 7].map((ago) => week(ago, NONE)),
];

let container: HTMLDivElement;
let root: Root;
let shows = 0;

const show = async (replyMood?: unknown) => {
    const body = replyMood === undefined ? PULSE : { ...PULSE, replyMood };
    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: true, status: 200, json: async () => body }) as Response));
    await act(async () => { root.render(<GrowthPulse key={shows++} />); });
    return Array.from(container.querySelectorAll("section")).find((item) => item.querySelector("h2")?.textContent === "Reply mood");
};
/** The rows with counts. On a phone the week is its own line above them. */
const rowsOf = (section: Element) => Array.from(section.querySelectorAll("tbody tr:not(.md\\:hidden)")).map((row) => Array.from(row.children).map((cell) => cell.textContent));

beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
});
afterEach(async () => {
    await act(async () => { root.unmount(); });
    container.remove();
    vi.unstubAllGlobals();
});

describe("reply mood on the Growth Pulse page", () => {
    it("lists eight weeks with the count of each group, newest first", async () => {
        const mood = (await show(EIGHT))!;
        expect(Array.from(mood.querySelectorAll("thead th")).map((cell) => cell.textContent)).toEqual(
            ["Week", "Interested", "Question", "Not interested", "Asked to stop", "Not read by AI", "Total"],
        );
        const rows = rowsOf(mood);
        expect(rows).toHaveLength(8);
        expect(rows[0]).toEqual(["14 Dec to 20 Dec", "1025%", "410%", "2050%", "25%", "410%", "40"]);
        expect(rows[1]![0]).toBe("7 Dec to 13 Dec");
    });

    it("shows no share for a week under 20 replies, and says why", async () => {
        const mood = (await show(EIGHT))!;
        expect(rowsOf(mood)[1]).toEqual(["7 Dec to 13 Dec", "3", "1", "0", "0", "1", "5"]);
        expect(mood.textContent).toContain("under 20 replies there is not enough data for a rate");
    });

    it("says No replies for a week without any, never 0%", async () => {
        const mood = (await show(EIGHT))!;
        expect(rowsOf(mood)[2]).toEqual(["30 Nov to 6 Dec", "No replies"]);
        expect(mood.querySelector("tbody td[colspan]")!.getAttribute("colspan")).toBe("6");
        expect(mood.textContent).not.toMatch(/(^|\D)0%/);
    });

    it("shows automatic away messages apart, only when there are any", async () => {
        expect((await show(EIGHT))!.textContent).toContain("Left out: 4 automatic away messages in these weeks.");
        expect((await show([week(0, [1, 0, 0, 0, 0], { away: 1 })]))!.textContent).toContain("Left out: 1 automatic away message in this week.");
        expect((await show([week(0, [1, 0, 0, 0, 0])]))!.textContent).not.toContain("away");
    });

    it("says which channels are in it, and why it differs from the number of leads who replied", async () => {
        const text = (await show(EIGHT))!.textContent!;
        expect(text).toContain("email, Instagram and Facebook messages");
        expect(text).toContain("WhatsApp and LinkedIn replies are not");
        expect(text).toContain("counts every message");
        expect(text).toContain("Leads who replied");
    });

    it("marks this week as so far, and compares nothing", async () => {
        const mood = (await show([week(0, [1, 0, 0, 0, 0], { soFar: true, to: "2026-12-17T08:45:00.000Z" }), week(1, [9, 0, 0, 0, 0])]))!;
        expect(rowsOf(mood)[0]![0]).toBe("14 Dec to 17 Dec, 2:15 pmSo far, not a whole week");
        expect(mood.textContent).not.toMatch(/\b(up|down) from\b/i);
    });

    it("says so when the first lead came in less than eight weeks ago, or after the week shown", async () => {
        expect((await show(EIGHT))!.textContent).not.toContain("before your first lead");
        expect((await show(EIGHT.slice(0, 3)))!.textContent).toContain("Weeks from before your first lead are not listed.");
        const mood = (await show([]))!;
        expect(mood.textContent).toContain("These weeks are from before your first lead");
        expect(mood.querySelector("table")).toBeNull();
    });

    it("shows one sentence and a link, not a table of nothing, when no week had a reply", async () => {
        const mood = (await show([0, 1, 2, 3, 4, 5, 6, 7].map((ago) => week(ago, NONE))))!;
        expect(mood.textContent).toContain("No replies in these weeks.");
        expect(mood.querySelector("table")).toBeNull();
        expect(Array.from(mood.querySelectorAll("a")).map((link) => link.getAttribute("href"))).toEqual(["/campaigns"]);
        // Away messages are not replies, so they do not bring the table back.
        const onlyAway = (await show([week(0, NONE, { away: 2 }), week(1, NONE)]))!;
        expect(onlyAway.querySelector("table")).toBeNull();
        expect(onlyAway.textContent).toContain("Left out: 2 automatic away messages in these weeks.");
        expect(onlyAway.textContent).not.toContain("not listed");
    });

    it("gives the week its own line on a phone, so every column fits", async () => {
        const mood = (await show(EIGHT.map((item, index) => ({ ...item, soFar: index === 0 }))))!;
        const lines = Array.from(mood.querySelectorAll("tbody tr.md\\:hidden th[scope=rowgroup]"));
        expect(lines).toHaveLength(8);
        expect(lines[0]!.textContent).toBe("14 Dec to 20 DecSo far, not a whole week");
        expect(lines[0]!.getAttribute("colspan")).toBe("6");
        // The week column is only there from tablet width up.
        for (const cell of mood.querySelectorAll("thead th:first-child, tbody th[scope=row]")) expect(cell.className).toContain("max-md:hidden");
    });

    it("lets the keyboard scroll the table when it does not fit", async () => {
        const mood = (await show(EIGHT))!;
        expect(mood.querySelector("[role=region][tabindex='0']")!.getAttribute("aria-label")).toBe("Reply mood");
    });

    it("leaves the section out when the API is older and does not send it", async () => {
        expect(await show()).toBeUndefined();
        expect(container.textContent).toContain("One sentence.");
    });
});
