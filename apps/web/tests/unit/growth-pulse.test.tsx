// @vitest-environment jsdom
import { act, StrictMode, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { SWRConfig } from "swr";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { findUnique, path } = vi.hoisted(() => ({ findUnique: vi.fn(), path: { now: "/analytics/pulse" } }));
vi.mock("@/lib/db", () => ({ prisma: { featureFlag: { findUnique } } }));
vi.mock("next/navigation", () => ({ usePathname: () => path.now, notFound: () => { throw new Error("NOT_FOUND"); } }));
vi.mock("next-auth/react", () => ({ useSession: () => ({ data: null }), signOut: vi.fn() }));
vi.mock("@/components/dashboard/WorkspaceSwitcher", () => ({ WorkspaceSwitcher: () => null }));
vi.mock("@/components/dashboard/EdgeStatusPlate", () => ({ EdgeStatusPlate: () => null }));

import GrowthPulsePage from "../../src/app/(dashboard)/analytics/pulse/page";
import { DashboardSidebar } from "../../src/components/dashboard/DashboardSidebar";
import { SectionTabs } from "../../src/components/dashboard/SectionTabs";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const WEEK = {
    weekStart: "2026-12-14", thisWeekStart: "2026-12-21", soFar: false, isNewTeam: false,
    period: { from: "2026-12-13T18:30:00.000Z", to: "2026-12-20T18:30:00.000Z" },
    previousPeriod: { from: "2026-12-06T18:30:00.000Z", to: "2026-12-13T18:30:00.000Z" },
};
const step = (key: string, label: string, count: number, percent: number | null, usualPercent: number | null, losesMost = false) => ({ key, label, count, percent, usualPercent, losesMost });
const channel = (key: string, label: string, now: number, before: number) =>
    ({ key, label, current: { leads: now, replied: 2, meetings: 1 }, previous: { leads: before, replied: 2, meetings: 3 } });
const BUSY = {
    ...WEEK,
    headline: "More leads came in, but fewer meetings were booked: 64 new leads, up from 40, and 3 meetings, down from 6.",
    numbers: { current: { leads: 64, replies: 12, meetings: 3, won: 1 }, previous: { leads: 40, replies: 12, meetings: 6, won: 0 } },
    funnel: [step("leads", "New leads", 64, null, null), step("contacted", "Contacted", 52, 81.3, 80), step("replied", "Replied", 9, 17.3, 50, true), step("meetings", "Meeting booked", 3, null, 50), step("won", "Won", 1, null, null)],
    channels: [
        channel("a", "Channel A", 1, 1), channel("b", "Channel B", 30, 20), channel("c", "Channel C", 3, 0), channel("d", "Channel D", 0, 9),
        channel("e", "Channel E", 20, 5), channel("f", "Channel F", 10, 5), channel("g", "Channel G", 0, 0),
    ],
    actions: [
        { key: "biggest_drop_off", what: "Look again at the messages your new leads get", why: "9 of 52 contacted leads replied (17.3%).", worth: { value: 8.5, unit: "meetings", how: "17 fewer replied" }, href: "/campaigns" },
        { key: "leads_not_contacted", what: "Contact the 12 new leads nobody has reached yet", why: "12 of the week's 64 new leads still have no contact recorded.", worth: { value: 0.4, unit: "meetings", how: "12 leads" }, href: "/leads?status=NEW" },
        { key: "channel_falling", what: "Compare Channel D with your other channels", why: "Channel D: 0 new leads, down from 9.", worth: null, href: "/analytics/channels" },
    ],
    notSeen: ["Ad spend is not on this page yet. The Channels page shows cost per lead for spend you enter there."],
};
const zero = { leads: 0, replies: 0, meetings: 0, won: 0 };
const QUIET = {
    ...BUSY,
    headline: "Nothing was recorded in either week: no new leads, replies, meetings or wins.",
    numbers: { current: zero, previous: zero }, funnel: BUSY.funnel.map((item) => ({ ...item, count: 0, percent: null, losesMost: false })),
    channels: [channel("g", "Channel G", 0, 0)], actions: [],
};

let container: HTMLDivElement;
let root: Root;
let fetched: string[];

const answer = (status: number, body: unknown) => vi.fn(async (url: string) => {
    fetched.push(url);
    return { ok: status === 200, status, json: async () => body } as Response;
});
const render = async (node: ReactNode) => {
    await act(async () => { root.render(node); });
    await act(async () => { await Promise.resolve(); });
    return container.textContent ?? "";
};
const show = async (status = 200, body: unknown = BUSY) => {
    vi.stubGlobal("fetch", answer(status, body));
    return render(await GrowthPulsePage());
};
const button = (label: string) => Array.from(container.querySelectorAll("button")).find((item) => item.textContent === label)!;
const section = (title: string) => Array.from(container.querySelectorAll("section")).find((item) => item.querySelector("h2")?.textContent === title);

beforeEach(() => {
    fetched = [];
    path.now = "/analytics/pulse";
    findUnique.mockResolvedValue({ isEnabled: true });
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
});
afterEach(async () => {
    await act(async () => { root.unmount(); });
    container.remove();
    vi.unstubAllGlobals();
});

describe("Growth Pulse page", () => {
    it("is the normal not-found page while the switch is off or unset", async () => {
        for (const row of [null, { isEnabled: false }]) {
            findUnique.mockResolvedValue(row);
            await expect(GrowthPulsePage()).rejects.toThrow("NOT_FOUND");
        }
        expect(findUnique).toHaveBeenCalledWith({ where: { key: "growth_pulse" }, select: { isEnabled: true } });
    });

    it("asks for the last full week, and shows its sentence, its dates and four numbers beside the week before", async () => {
        const text = await show();
        expect(fetched).toEqual(["/api/proxy/analytics/pulse"]);
        expect(text).toContain(BUSY.headline);
        expect(text).toContain("14 Dec to 20 Dec, compared with 7 Dec to 13 Dec");
        expect(Array.from(container.querySelectorAll("dl > div")).map((tile) => tile.textContent)).toEqual([
            "New leads64Up from 40", "Leads who replied12Same as before", "Meetings booked3Down from 6", "Deals won1Up from 0",
        ]);
        expect(text).not.toMatch(/undefined|NaN|null/);
    });

    it("marks the step that loses the most leads, and says why the steps differ from the four numbers", async () => {
        await show();
        const lost = section("Where leads are lost")!;
        const rows = Array.from(lost.querySelectorAll("tbody tr")).map((row) => Array.from(row.children).map((cell) => cell.textContent));
        expect(rows[0]).toEqual(["New leads", "64", "—", "—"]);
        expect(rows[2]).toEqual(["RepliedMost leads are lost here", "9", "17.3%", "50%"]);
        expect(rows[3]).toEqual(["Meeting booked", "3", "Not enough data", "50%"]);
        expect(lost.textContent).toContain("got at least this far");
        expect(lost.textContent).toContain("The four numbers above count every lead");
    });

    it("lists the five largest channels and links to the full table", async () => {
        await show();
        const channels = section("New leads by channel")!;
        expect(Array.from(channels.querySelectorAll("tbody th")).map((cell) => cell.textContent)).toEqual(["Channel B", "Channel E", "Channel F", "Channel C", "Channel A"]);
        expect(channels.querySelector('a[href="/analytics/channels"]')).not.toBeNull();
        expect(channels.textContent).toContain("1 more channel");
    });

    it("gives each action its reason, its size and the page to do it on", async () => {
        await show();
        const items = Array.from(section("Do this next")!.querySelectorAll("li"));
        expect(items.map((item) => item.querySelector("a")!.getAttribute("href"))).toEqual(["/campaigns", "/leads?status=NEW", "/analytics/channels"]);
        expect(items[0]!.textContent).toContain("Size: about 9 meetings (17 fewer replied)");
        expect(items[1]!.textContent).toContain("Size: less than 1 meeting (12 leads)");
        expect(items[2]!.textContent).toContain("Too early to size");
        expect(section("What we could not see")!.textContent).toContain("Ad spend is not on this page yet");
    });

    it("has no empty list when nothing was missing from the week", async () => {
        await show(200, { ...BUSY, notSeen: [] });
        expect(section("What we could not see")).toBeUndefined();
        expect(section("Do this next")).toBeDefined();
    });

    it("words sizes in deals and money, and breaks a long product name instead of the page", async () => {
        const name = "x".repeat(60);
        await show(200, { ...BUSY, actions: [
            { key: "win_rate_falling", what: "Go through the deals you lost and save why", why: "6 of 30 closed deals were won (20%).", worth: { value: 9, unit: "deals", how: "fewer deals won" }, href: "/leads?pipelineState=CLOSED_LOST" },
            { key: "one_product_carries_sales", what: `Promote another product next to "${name}"`, why: `"${name}" brought in 8,400 INR.`, worth: { value: 8400.5, unit: "INR", how: "net revenue" }, href: "/analytics/products" },
        ] });
        const items = Array.from(section("Do this next")!.querySelectorAll("li"));
        expect(items.map((item) => item.querySelector("p:last-child")!.textContent)).toEqual(["Size: 9 deals (fewer deals won)", "Size: about 8,401 INR (net revenue)"]);
        expect(items[1]!.className).toContain("overflow-wrap:anywhere"); // break-words still makes the page as wide as the name
    });

    it("says nothing needs to change in a quiet week", async () => {
        const text = await show(200, QUIET);
        expect(text).toContain("Nothing needs to change this week");
        expect(section("Do this next")!.querySelector("a")).toBeNull();
        expect(section("Where leads are lost")!.querySelector("table")).toBeNull();
        expect(section("New leads by channel")!.querySelector("table")).toBeNull();
    });

    it("shows a new team setup steps, not zeros", async () => {
        const text = await show(200, { ...WEEK, isNewTeam: true });
        expect(Array.from(container.querySelectorAll("li a")).map((link) => link.getAttribute("href"))).toEqual(["/setup", "/leads/import", "/campaigns/new"]);
        expect(text).not.toContain("Deals won");
        expect(container.querySelector("table")).toBeNull();
    });

    it("says a failure is usually temporary and loads the same week again on Retry", async () => {
        await show(500, { error: "Internal Server Error" });
        expect(Array.from(container.querySelectorAll("[role=alert] p")).map((line) => line.textContent)).toEqual(["Could not load the Growth Pulse", "This is usually temporary."]);
        vi.stubGlobal("fetch", answer(200, BUSY));
        await act(async () => { button("Retry").click(); });
        expect(container.querySelector("[role=alert]")).toBeNull();
        expect(container.textContent).toContain(BUSY.headline);
        expect(new Set(fetched).size).toBe(1);
    });

    it("moves a week at a time from the last full week, and not past this week", async () => {
        await show();
        await act(async () => { button("Previous week").click(); });
        expect(fetched.at(-1)).toBe("/api/proxy/analytics/pulse?week=2026-12-07");
        await act(async () => { button("Next week").click(); });
        expect(fetched.at(-1)).toBe("/api/proxy/analytics/pulse?week=2026-12-14");
        vi.stubGlobal("fetch", answer(200, { ...BUSY, weekStart: "2026-12-21", soFar: true, period: { from: "2026-12-20T18:30:00.000Z", to: "2026-12-24T08:45:00.000Z" } }));
        await act(async () => { button("Next week").click(); });
        expect(fetched.at(-1)).toBe("/api/proxy/analytics/pulse?week=2026-12-21");
        expect(container.textContent).toContain("This week so far: 21 Dec to 24 Dec, 2:15 pm");
        expect(button("Next week").getAttribute("aria-disabled")).toBe("true");
        const asked = fetched.length;
        await act(async () => { button("Next week").click(); });
        expect(fetched).toHaveLength(asked);
    });

    it("reaches a new week that starts while the page is open", async () => {
        await show();
        await act(async () => { button("Next week").click(); });
        expect(button("Next week").getAttribute("aria-disabled")).toBe("true");
        // Monday 28 December comes: the next answer, for any week, says so.
        vi.stubGlobal("fetch", answer(200, { ...BUSY, thisWeekStart: "2026-12-28" }));
        await act(async () => { button("Previous week").click(); });
        await act(async () => { button("Next week").click(); });
        await act(async () => { button("Next week").click(); });
        expect(fetched.at(-1)).toBe("/api/proxy/analytics/pulse?week=2026-12-28");
    });

    it("keeps the keyboard on the week buttons while a week loads and at the last one", async () => {
        await show();
        vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
        const next = button("Next week");
        next.focus();
        await act(async () => { next.click(); });
        expect(container.querySelector("[role=status]")!.textContent).toBe("Loading the Growth Pulse");
        expect(next.disabled).toBe(false);
        expect(document.activeElement).toBe(next);
        const previous = button("Previous week");
        previous.focus();
        await act(async () => { previous.click(); });
        expect(document.activeElement).toBe(previous);
    });

    it("tells a screen reader when the week has loaded, and lets the keyboard scroll the tables", async () => {
        await show();
        expect(container.querySelector("[role=status]")!.textContent).toBe(`14 Dec to 20 Dec. ${BUSY.headline}`);
        expect(Array.from(container.querySelectorAll("[role=region][tabindex='0']")).map((item) => item.getAttribute("aria-label")))
            .toEqual(["Where leads are lost", "New leads by channel"]);
    });

    it("shows no error for a request it dropped itself", async () => {
        // Strict mode runs the effect twice on one page: the first request is dropped, the second one is kept.
        let failFirst: (reason: Error) => void = () => {};
        const dropped = new Promise<Response>((_, reject) => { failFirst = reject; });
        const load = vi.fn().mockReturnValueOnce(dropped).mockImplementation(answer(200, BUSY));
        vi.stubGlobal("fetch", load);
        await render(<StrictMode>{await GrowthPulsePage()}</StrictMode>);
        expect(load).toHaveBeenCalledTimes(2);
        expect(container.textContent).toContain(BUSY.headline);
        await act(async () => { failFirst(new DOMException("Aborted", "AbortError")); });
        expect(container.querySelector("[role=alert]")).toBeNull();
        expect(container.textContent).toContain(BUSY.headline);
    });

    it("does not let a dropped request's late answer replace the newer one", async () => {
        let answerFirst: (body: unknown) => void = () => {};
        const answers = [() => new Promise((resolve) => { answerFirst = resolve; }), async () => BUSY];
        vi.stubGlobal("fetch", vi.fn(async () => ({ ok: true, status: 200, json: answers.shift() }) as unknown as Response));
        await render(<StrictMode>{await GrowthPulsePage()}</StrictMode>);
        await act(async () => { answerFirst(QUIET); });
        expect(container.textContent).toContain(BUSY.headline);
    });
});

describe("the Measure menu", () => {
    const menu = (status: unknown, node: ReactNode) => render(
        <SWRConfig value={{ provider: () => new Map(), fallback: { "/api/settings/hidden-features": status, "/api/approvals": {}, "/api/proxy/inbox/counts": {}, "/api/proxy/billing/current-plan": {} }, revalidateOnMount: false, revalidateIfStale: false }}>
            {node}
        </SWRConfig>,
    );
    const hrefs = () => Array.from(container.querySelectorAll("nav a")).map((link) => link.getAttribute("href"));

    it("has no Growth Pulse tab, greyed out or not, while the switch is off or not known", async () => {
        path.now = "/analytics/roi";
        for (const status of [{ features: [] }, { features: [], growthPulse: false }]) {
            expect(await menu(status, <SectionTabs />)).not.toContain("Growth Pulse");
            expect(hrefs()[0]).toBe("/analytics/roi");
        }
    });

    it("puts the tab first while the switch is on", async () => {
        await menu({ features: [], growthPulse: true }, <SectionTabs />);
        expect(hrefs().slice(0, 2)).toEqual(["/analytics/pulse", "/analytics/roi"]);
        expect(container.querySelector('[aria-current="page"]')!.textContent).toBe("Growth Pulse");
    });

    it("opens ROI from the sidebar as today, and the pulse only while the switch is on", async () => {
        const measure = () => Array.from(container.querySelectorAll("a")).find((link) => link.textContent === "Measure")!.getAttribute("href");
        await menu({ features: [] }, <DashboardSidebar isOpen onClose={() => {}} />);
        expect(measure()).toBe("/analytics/roi");
        await menu({ features: [], growthPulse: true }, <DashboardSidebar isOpen onClose={() => {}} />);
        expect(measure()).toBe("/analytics/pulse");
    });
});
