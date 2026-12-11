// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock("@/lib/api/browserBase", () => ({ getBrowserApiBase: () => "/api/proxy" }));

import { NetjanaIntelCard } from "@/components/leads/NetjanaIntelCard";
import LeadsSelectionGrid from "@/components/leads/LeadsSelectionGrid";

const lead = {
    id: "l1", fullName: "Asha Rao", email: "asha@example.com", company: "Example Foods", domain: "example.com",
    jobTitle: "Head of Operations", location: "Pune", status: "NEW", intentScore: null,
    enrichedData: {
        netjanaData: { emailStatus: "unverified", score: 0.667, details: { annual_turnover: "5 crore" }, updatedAt: "2026-12-11T00:00:00.000Z" },
        websiteSignals: {
            domain: "example.com", checkedAt: "2026-12-10T00:00:00.000Z",
            values: {
                hiring_open_roles: { present: true, evidenceUrl: "https://example.com/jobs" },
                running_ads: { present: true, evidenceUrl: "javascript:alert(1)" },
                blog_stale: { present: false },
            },
        },
    },
};

describe("NetJana intelligence screens", () => {
    let container: HTMLDivElement;
    let root: Root;

    beforeEach(() => {
        (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
        container = document.createElement("div");
        document.body.appendChild(container);
        root = createRoot(container);
        vi.stubGlobal("fetch", vi.fn(() => Promise.resolve(new Response("{}"))));
    });
    afterEach(() => {
        act(() => root.unmount());
        container.remove();
        vi.unstubAllGlobals();
    });

    const render = (node: React.ReactElement) => act(() => root.render(node));

    it("shows the person, the company, website signs and the file's own columns", () => {
        render(<NetjanaIntelCard lead={lead} />);
        for (const text of ["Head of Operations", "Pune", "Example Foods", "Email not verified", "Hiring for your target roles", "Annual turnover", "5 crore", "67%"]) {
            expect(container.textContent).toContain(text);
        }
        expect(container.textContent).not.toContain("Blog not updated");
        expect([...container.querySelectorAll("a")].map((a) => a.getAttribute("href"))).toEqual(["https://example.com/jobs"]);
    });

    it("drops NetJana's unverified warning once the address has been checked here", () => {
        render(<NetjanaIntelCard lead={{ ...lead, emailStatus: "VERIFIED" }} />);
        expect(container.textContent).not.toContain("Email not verified");
    });

    it("shows nothing for a lead that did not come from NetJana", () => {
        render(<NetjanaIntelCard lead={{ ...lead, enrichedData: {} }} />);
        expect(container.innerHTML).toBe("");
    });

    it("lists leads as a table with title, location and website signs, and keeps selection", () => {
        render(<LeadsSelectionGrid leads={[lead, { ...lead, id: "l2", fullName: "Dev Mehta", enrichedData: null }]} />);
        const rows = container.querySelectorAll("tbody tr");
        expect(rows).toHaveLength(2);
        expect(rows[0]!.textContent).toContain("Head of Operations");
        expect(rows[0]!.textContent).toContain("Pune");
        expect(rows[0]!.textContent).toContain("Running ads");
        expect(rows[1]!.textContent).toContain("Not checked");
        act(() => rows[0]!.querySelector("input")!.click());
        expect(container.textContent).toContain("1 selected");
    });
});
