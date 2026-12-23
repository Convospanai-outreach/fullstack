// @vitest-environment jsdom
import { act, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { SWRConfig } from "swr";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock("@/modules/workflow/workflowEngine", () => ({ WorkflowEngine: { execute: vi.fn() } }));
vi.mock("@/components/crm/LeadWorkflowRail", () => ({ LeadWorkflowRail: () => null }));

import CallerPage from "@/app/(dashboard)/caller/page";
import { LeadDetail } from "@/components/crm/LeadDetail";
import LeadsSelectionGrid from "@/components/leads/LeadsSelectionGrid";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });
const lead = {
    id: "lead-1", fullName: "Ravi Kumar", company: "Acme", jobTitle: "Head", location: "Pune", linkedIn: "", email: "ravi@acme.test",
    status: "REPLIED", intentScore: 0.4, leadScore: 30, pipelineState: "HOT", hotAt: "2026-12-10T08:00:00.000Z",
};
const score = {
    factors: [
        { name: "Clicked links", contribution: 0.3, explanation: "2 emails in the last 30 days" },
        { name: "Accepted invitation", contribution: 0, explanation: "Not yet" },
    ],
    stage: { current: "HOT", changedAt: "2026-12-10T08:00:00.000Z", cause: "REPLY", why: "Wrote an interested reply" },
};

describe("screens show the lead's real stage, not one worked out from the score", () => {
    let container: HTMLDivElement;
    let root: Root;
    let explain: () => Response;
    const fetchMock = vi.fn();
    const settle = async () => { for (let i = 0; i < 3; i++) await act(async () => new Promise((r) => setTimeout(r, 0))); };
    const render = async (node: ReactElement) => {
        await act(async () => root.render(<SWRConfig value={{ provider: () => new Map(), dedupingInterval: 0, shouldRetryOnError: false }}>{node}</SWRConfig>));
        await settle();
        return container.textContent ?? "";
    };
    const panel = () => [...container.querySelectorAll("h3")].find((h) => h.textContent?.includes("Stage and score"))!.parentElement!.parentElement!;

    beforeEach(() => {
        container = document.createElement("div");
        document.body.appendChild(container);
        root = createRoot(container);
        vi.stubGlobal("fetch", fetchMock);
        vi.stubGlobal("alert", vi.fn());
        explain = () => json(200, { success: true, data: score });
        fetchMock.mockReset().mockImplementation(async (url: string) => {
            if (url.endsWith("/scoring/explain/lead-1")) return explain();
            if (url.endsWith("/caller/queue")) return json(200, { assigned: [{ id: "q1", status: "OPEN", lead: { ...lead, threads: [] } }], pool: [] });
            if (url.endsWith("/leads/lead-1")) return json(200, lead);
            if (url.includes("/caller/brief")) return json(404, {});
            return json(200, {});
        });
    });
    afterEach(() => {
        act(() => root.unmount());
        container.remove();
        vi.unstubAllGlobals();
    });

    it("lead list: the stage of each lead", async () => {
        await render(<LeadsSelectionGrid leads={[lead, { ...lead, id: "lead-2", intentScore: 0.95, pipelineState: "COLD" }]} />);
        const rows = [...container.querySelectorAll("tbody tr")].map((row) => row.textContent);
        expect(rows[0]).toContain("Hot");
        expect(rows[1]).toContain("Cold");
        expect(rows[1]).not.toMatch(/hot/i);
    });

    it("caller page: the stage of the lead being called", async () => {
        const text = await render(<CallerPage />);
        expect(text).toContain("StageHot");
        expect(text).not.toContain("COLD");
        expect(text).not.toContain("Calculated Tier");
    });

    it("lead page: the stage, why and since when, and what the score is made of", async () => {
        await render(<LeadDetail lead={lead} />);
        const text = panel().textContent!;
        expect(text).toContain("Hot");
        expect(text).toContain("Score30of 100 points");
        expect(text).toContain(`Wrote an interested reply (${new Date(score.stage.changedAt).toLocaleDateString()})`);
        expect(text).toContain("Clicked links30 points2 emails in the last 30 days");
        expect(text).toContain("Accepted invitation0 pointsNot yet");
        expect(container.textContent).not.toMatch(/\b(40|70)%/);
    });

    it("lead page: shows the points the server counts, also when a company signal did not write them on the lead", async () => {
        explain = () => json(200, { success: true, data: { ...score, points: 90 } });
        await render(<LeadDetail lead={{ ...lead, leadScore: 0 }} />);
        expect(panel().textContent).toContain("Score90of 100 points");
    });

    it("lead page: says nothing about why when no reason was recorded", async () => {
        explain = () => json(200, { success: true, data: { ...score, stage: null } });
        await render(<LeadDetail lead={lead} />);
        expect(panel().textContent).toContain("Hot");
        expect(panel().textContent).toContain("Clicked links");
        expect(panel().textContent).not.toContain("Why this stage");
    });

    it("lead page: says so when the lead has no points", async () => {
        explain = () => json(200, { success: true, data: { ...score, factors: [] } });
        await render(<LeadDetail lead={lead} />);
        expect(panel().textContent).toContain("No points yet.");
    });

    it("lead page: keeps the stage when the details do not load, and loads them on request", async () => {
        explain = () => json(500, { error: "no" });
        await render(<LeadDetail lead={lead} />);
        expect(panel().textContent).toContain("Hot");
        expect(panel().textContent).toContain("The score details did not load.");
        explain = () => json(200, { success: true, data: score });
        await act(async () => [...panel().querySelectorAll("button")].find((b) => b.textContent === "Try again")!.click());
        await settle();
        expect(panel().textContent).toContain("Clicked links");
    });

    it("lead page: reads the details again after a new score", async () => {
        await render(<LeadDetail lead={lead} />);
        explain = () => json(200, { success: true, data: { ...score, factors: [{ name: "Buying signal", contribution: 0.25, explanation: "Hiring" }] } });
        await act(async () => [...container.querySelectorAll("button")].find((b) => b.textContent?.includes("Re-Score Intent"))!.click());
        await settle();
        expect(panel().textContent).toContain("Buying signal25 points");
    });
});
