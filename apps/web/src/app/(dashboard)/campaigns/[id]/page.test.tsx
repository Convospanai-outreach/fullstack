// @vitest-environment jsdom
import { act, Suspense } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { query } = vi.hoisted(() => ({ query: { current: "" } }));
vi.mock("next/navigation", () => ({
    useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
    useSearchParams: () => new URLSearchParams(query.current),
    usePathname: () => "/campaigns/c1",
}));

import CampaignDetailPage from "@/app/(dashboard)/campaigns/[id]/page";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const campaign = { id: "c1", name: "Launch", status: "active", targetCount: 0, completedCount: 1, createdAt: "2026-12-01T00:00:00Z", updatedAt: "2026-12-01T00:00:00Z" };
const analytics = { funnel: { sent: 4, opened: 2, clicked: 0, replied: 1 }, timeline: [], leadsByStatus: { NEW: 3, CONTACTED: 1 } };

describe("campaign page numbers", () => {
    let container: HTMLDivElement;
    let root: Root;
    const settle = async () => { for (let i = 0; i < 4; i++) await act(async () => new Promise((r) => setTimeout(r, 0))); };
    const open = async (tab: string) => {
        query.current = tab;
        await act(async () => root.render(<Suspense fallback={null}><CampaignDetailPage params={Promise.resolve({ id: "c1" })} /></Suspense>));
        await settle();
    };

    beforeEach(() => {
        container = document.createElement("div");
        document.body.appendChild(container);
        root = createRoot(container);
        vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
        vi.stubGlobal("fetch", vi.fn(async (url: string) => {
            const body = url.includes("/analytics/v2") ? { success: true, data: analytics } : url.endsWith("/campaigns/c1") ? campaign : {};
            return new Response(JSON.stringify(body), { status: 200 });
        }));
    });

    afterEach(() => {
        act(() => root.unmount());
        container.remove();
        vi.unstubAllGlobals();
    });

    it("works out the completion rate from the campaign's leads", async () => {
        await open("");
        const tile = [...container.querySelectorAll("p")].find((p) => p.textContent === "Completion Rate")!;
        expect(tile.nextElementSibling!.textContent).toBe("25%");
    });

    it("shows the analytics numbers and no canned advice", async () => {
        await open("tab=analytics");
        expect(container.textContent).toContain("Reply Rate");
        expect(container.textContent).toContain("25.0%");
        expect(container.textContent).not.toContain("above your baseline");
    });
});
