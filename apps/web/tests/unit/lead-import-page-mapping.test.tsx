// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it, vi } from "vitest";

const { importCSV } = vi.hoisted(() => ({ importCSV: vi.fn().mockResolvedValue({ created: 0, skipped: 0, errors: [] }) }));
vi.mock("@/lib/api/leads", () => ({ importCSV }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }), useSearchParams: () => new URLSearchParams() }));

import ImportLeadsPage from "@/app/(dashboard)/leads/import/page";

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

const CSV = "Company Name,Full Name,Email,Job Title,LinkedIn URL,City,Company Size,Industry,Capacity,Budget Allocation\nAcme,Jane Doe,jane@acme.example,CTO,https://linkedin.com/in/jane,Pune,50,Software,200,10\n";

describe("lead import page field mapping", () => {
    it("shows and sends company, job title, location, company size and industry columns", async () => {
        const container = document.createElement("div");
        document.body.appendChild(container);
        const root = createRoot(container);
        await act(async () => root.render(<ImportLeadsPage />));

        const input = container.querySelector<HTMLInputElement>('input[type="file"]')!;
        Object.defineProperty(input, "files", { value: [new File([CSV], "leads.csv")] });
        await act(async () => {
            input.dispatchEvent(new Event("change", { bubbles: true }));
        });
        await vi.waitFor(() => expect(container.querySelectorAll("select").length).toBe(10));

        // A select whose value has no matching option reads as "", so this covers detection and options.
        expect([...container.querySelectorAll("select")].map((s) => s.value)).toEqual(
            ["company", "fullName", "email", "jobTitle", "linkedIn", "location", "companySize", "industry", "", ""],
        );

        const button = [...container.querySelectorAll("button")].find((b) => b.textContent === "Import Leads")!;
        await act(async () => button.click());
        expect(importCSV.mock.calls[0]![1]).toEqual({
            "Company Name": "company",
            "Full Name": "fullName",
            Email: "email",
            "Job Title": "jobTitle",
            "LinkedIn URL": "linkedIn",
            City: "location",
            "Company Size": "companySize",
            Industry: "industry",
        });

        act(() => root.unmount());
        container.remove();
    });
});
