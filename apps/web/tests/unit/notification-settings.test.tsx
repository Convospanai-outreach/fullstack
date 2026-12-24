// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { SWRConfig } from "swr";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import NotificationsPage from "@/app/(dashboard)/settings/notifications/page";

const LABEL = "Weekly growth summary";
let saved: Record<string, unknown>;
let menu: unknown;
let posted: unknown[];
let container: HTMLDivElement;
let root: Root;

const fetchMock = vi.fn(async (url: string, options?: RequestInit) => {
    if (url === "/api/settings/hidden-features") return Response.json(menu);
    if (options?.method === "POST") {
        const body = JSON.parse(String(options.body));
        posted.push([url, body]);
        Object.assign(saved, body);
        return Response.json(saved);
    }
    return Response.json(url.endsWith("/slack") ? { connected: false } : { notifications: { ...saved } });
});

async function show() {
    root = createRoot(container);
    await act(async () => root.render(<SWRConfig value={{ provider: () => new Map(), dedupingInterval: 0 }}><NotificationsPage /></SWRConfig>));
    for (let i = 0; i < 3; i++) await act(async () => new Promise((resolve) => setTimeout(resolve, 0)));
}
const labels = () => Array.from(container.querySelectorAll("[role=switch]")).map((item) => item.getAttribute("aria-label"));
const toggle = (label: string) => container.querySelector(`[role=switch][aria-label="${label}"]`) as HTMLButtonElement;

describe("notification settings: the weekly growth email", () => {
    beforeEach(() => {
        vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
        vi.stubGlobal("fetch", fetchMock);
        saved = { emailGlobal: true, emailCampaign: true, emailLeads: true, digestEnabled: true, weeklyPulseEnabled: true, inAppGlobal: true };
        menu = { features: [], growthPulse: true };
        posted = [];
        container = document.createElement("div");
        document.body.appendChild(container);
    });
    afterEach(() => {
        act(() => root.unmount());
        container.remove();
        vi.unstubAllGlobals();
    });

    it("has its own switch after the daily one, which saves and reads back without touching the daily one", async () => {
        await show();
        expect(labels()).toEqual(["Global Email Switch", "Campaign Updates", "New Leads", "Daily Digest", LABEL, "Global In-App Notifications"]);
        expect(toggle(LABEL).getAttribute("aria-checked")).toBe("true");
        await act(async () => toggle(LABEL).click());
        expect(posted).toEqual([["/api/proxy/settings/notifications", { weeklyPulseEnabled: false }]]);

        act(() => root.unmount());
        await show();
        expect(toggle(LABEL).getAttribute("aria-checked")).toBe("false");
        expect(toggle("Daily Digest").getAttribute("aria-checked")).toBe("true");
    });

    it("is hidden while the Growth Pulse is off, or when that can't be read", async () => {
        for (const answer of [{ features: [], growthPulse: false }, { features: [], degraded: true }]) {
            menu = answer;
            await show();
            expect(labels()).not.toContain(LABEL);
            expect(labels()).toContain("Daily Digest");
            act(() => root.unmount());
        }
        await show();
    });

    it("is hidden while the API is older than the page and would drop the change", async () => {
        delete saved["weeklyPulseEnabled"];
        await show();
        expect(labels()).not.toContain(LABEL);
        await act(async () => toggle("Daily Digest").click());
        expect(posted).toEqual([["/api/proxy/settings/notifications", { digestEnabled: false }]]);
    });
});
