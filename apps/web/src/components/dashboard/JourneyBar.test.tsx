// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { SWRConfig } from "swr";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("next/link", () => ({ default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => <a href={href} {...rest}>{children}</a> }));

import { JourneyBar } from "./JourneyBar";

const counts = { leads: 412, newLeads: 38, reached: 186, engaged: 23, meetings: 6, hot: 0, sentLast7Days: 40, connectedMailboxes: 1 };

describe("JourneyBar", () => {
    let container: HTMLDivElement;
    let root: Root;

    beforeEach(() => {
        (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
        container = document.createElement("div");
        document.body.appendChild(container);
        root = createRoot(container);
    });

    afterEach(() => {
        act(() => root.unmount());
        container.remove();
        vi.unstubAllGlobals();
    });

    async function render(journey: { ok: boolean; body?: unknown }, needs: unknown) {
        vi.stubGlobal("fetch", vi.fn(async (url: string) => {
            if (url === "/api/dashboard/journey") return { ok: journey.ok, status: journey.ok ? 200 : 500, json: async () => journey.body };
            return { ok: true, status: 200, json: async () => needs };
        }));
        await act(async () => {
            root.render(<SWRConfig value={{ provider: () => new Map() }}><JourneyBar /></SWRConfig>);
        });
        await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
    }

    it("shows a count per funnel step and the next step, linked to where to act", async () => {
        await render({ ok: true, body: counts }, { needsYou: [{ type: "unread_replies", count: 7, href: "/inbox?filter=unread" }] });
        const text = container.textContent ?? "";
        expect(text).toContain("Leads412");
        expect(text).toContain("+38 this week");
        expect(text).toContain("Meetings6");
        expect(text).toContain("7 replies are waiting for an answer.");
        expect(container.querySelector("a[href='/inbox?filter=unread']")?.textContent).toContain("Open Inbox");
    });

    it("renders nothing when the counts fail, so an outage doesn't look like an empty funnel", async () => {
        await render({ ok: false }, { needsYou: [] });
        expect(container.innerHTML).toBe("");
    });
});
