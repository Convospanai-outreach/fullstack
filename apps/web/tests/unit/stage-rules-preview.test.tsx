// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { SWRConfig } from "swr";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { StageRulesPreview } from "@/app/(dashboard)/settings/governance/StageRulesPreview";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const move = { leadId: "lead-1", name: "Ravi Kumar", company: "Acme", from: "COLD", to: "WARM", points: 30, why: "Clicked links in 2 emails" };
const preview = {
    rulesOn: false,
    now: { COLD: 1200, WARM: 8, HOT: 3 },
    then: { COLD: 1198, WARM: 9, HOT: 4 },
    moveCount: 2,
    moves: [move, { leadId: "lead-2", name: null, company: null, from: "HOT", to: "WARM", points: 37, why: "Points faded" }],
    unknownOrigin: 0,
};

describe("preview of the points switch", () => {
    let container: HTMLDivElement;
    let root: Root;
    const fetchMock = vi.fn();
    const render = async (body: unknown, status = 200) => {
        fetchMock.mockImplementation(() => Promise.resolve(new Response(JSON.stringify(body), { status })));
        await act(async () => root.render(<SWRConfig value={{ provider: () => new Map(), dedupingInterval: 0, shouldRetryOnError: false }}><StageRulesPreview /></SWRConfig>));
        await act(async () => new Promise((r) => setTimeout(r, 0)));
        return container.textContent ?? "";
    };

    beforeEach(() => {
        container = document.createElement("div");
        document.body.appendChild(container);
        root = createRoot(container);
        vi.stubGlobal("fetch", fetchMock);
        fetchMock.mockReset();
    });
    afterEach(() => {
        act(() => root.unmount());
        container.remove();
        vi.unstubAllGlobals();
    });

    it("shows the counts now and with points, and every lead that would move with its reason", async () => {
        const text = await render(preview);
        expect(fetchMock.mock.calls[0]![0]).toMatch(/\/lead-stages\/preview$/);
        const rows = [...container.querySelectorAll("tr")].map((row) => [...row.children].map((cell) => cell.textContent));
        expect(rows).toContainEqual(["Now", "1,200", "8", "3"]);
        expect(rows).toContainEqual(["With points", "1,198", "9", "4"]);
        expect(rows).toContainEqual(["Ravi Kumar", "Acme", "Cold to Warm", "30", "Clicked links in 2 emails"]);
        expect(rows).toContainEqual(["Name unknown", "Unknown", "Hot to Warm", "37", "Points faded"]);
        expect(container.querySelector('a[href="/leads/lead-1"]')?.textContent).toBe("Ravi Kumar");
        expect(text).toContain("2 leads would move");
        expect(text).toContain("An AI check confirms every move up by points first, so fewer leads may move.");
        expect(text).not.toContain("are shown");
        expect(text).not.toContain("before reasons were recorded");
    });

    it("says the leads will move at the next check once the switch is on, and that the list is cut", async () => {
        const text = await render({ ...preview, rulesOn: true, moveCount: 75, moves: Array.from({ length: 50 }, (_, i) => ({ ...move, leadId: `lead-${i}` })) });
        expect(text).toContain("75 leads will move at the next check");
        expect(text).toContain("The first 50 are shown.");
    });

    it.each([
        [1, "1 lead was set before reasons were recorded, so it stays where it is."],
        [12, "12 leads were set before reasons were recorded, so they stay where they are."],
    ])("says that %i leads without a recorded reason stay, also when nothing moves", async (unknownOrigin, line) => {
        const text = await render({ ...preview, moveCount: 0, moves: [], unknownOrigin });
        expect(text).toContain("No lead would move.");
        expect(text).toContain(line);
        expect(text).not.toContain("AI check");
    });

    it("says when it did not load, and loads again on request", async () => {
        expect(await render({ error: "no" }, 500)).toContain("The preview did not load.");
        fetchMock.mockImplementation(() => Promise.resolve(new Response(JSON.stringify(preview))));
        await act(async () => container.querySelector("button")!.click());
        await vi.waitFor(() => expect(container.textContent).toContain("2 leads would move"));
    });
});
