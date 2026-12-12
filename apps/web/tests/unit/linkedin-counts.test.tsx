// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LinkedInCounts } from "@/modules/linkedin-runner/ui/LinkedInCounts";

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

async function render(body: unknown, ok = true, status = ok ? 200 : 500) {
    vi.stubGlobal("fetch", vi.fn(async () => ({ ok, status, json: async () => body })));
    const host = document.createElement("div");
    await act(async () => createRoot(host).render(<LinkedInCounts />));
    return host;
}

describe("LinkedIn activity card", () => {
    afterEach(() => vi.unstubAllGlobals());

    it("shows the person's counts for both periods and their limit", async () => {
        const host = await render({ week: { invites: 7, accepted: 3, replies: 1 }, month: { invites: 25, accepted: 11, replies: 4 }, weeklyInviteCap: 40 });

        expect([...host.querySelectorAll("tbody tr")].map((row) => [...row.children].map((cell) => cell.textContent))).toEqual([
            ["Last 7 days", "7", "3", "1"],
            ["Last 30 days", "25", "11", "4"],
        ]);
        expect(host.textContent).toContain("Weekly invitation limit: 40");
    });

    it("asks for a workspace when none is chosen", async () => {
        const host = await render({}, false, 409);

        expect(host.textContent).toContain("Choose a workspace to see your counts.");
    });

    it("says so when the counts can't be loaded", async () => {
        const host = await render({}, false);

        expect(host.textContent).toContain("Couldn't load your counts.");
    });
});
