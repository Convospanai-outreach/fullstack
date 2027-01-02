// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { toast } from "sonner";
import { LeadDetail } from "./LeadDetail";

vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

vi.mock("@/components/crm/LeadWorkflowRail", () => ({ LeadWorkflowRail: () => null }));
vi.mock("./LeadCustomFieldsPanel", () => ({ default: () => null }));
vi.mock("@/components/leads/NetjanaIntelCard", () => ({ NetjanaIntelCard: () => null }));

const lead = { id: "lead-1", fullName: "Asha Rao", company: "Acme", jobTitle: "CFO", location: "Pune", linkedIn: "https://www.linkedin.com/in/asha", status: "NEW" };
let action: () => Response;
const fetchMock = vi.fn(async (url: string) => url.endsWith("/leads/lead-1/action") ? action() : new Response(JSON.stringify({ error: "not under test" }), { status: 200 }));

let container: HTMLDivElement;
let root: Root;
const button = () => [...container.querySelectorAll("button")].find((b) => b.textContent?.includes("Add LinkedIn message task"))!;

// Nothing is sent on LinkedIn from here, so the page must not say so.
describe("LinkedIn buttons on the lead page", () => {
    beforeEach(() => {
        (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
        vi.clearAllMocks();
        vi.stubGlobal("fetch", fetchMock);
        container = document.body.appendChild(document.createElement("div"));
        root = createRoot(container);
    });
    afterEach(() => { act(() => root.unmount()); container.remove(); vi.unstubAllGlobals(); });

    it("says a task was added", async () => {
        action = () => new Response(JSON.stringify({ success: true }), { status: 200 });
        await act(async () => root.render(<LeadDetail lead={lead} />));
        await act(async () => button().click());
        expect(toast.success).toHaveBeenCalledWith(expect.stringContaining("Task added"), expect.anything());
    });

    it("shows why when the task was refused", async () => {
        action = () => new Response(JSON.stringify({ error: "This lead is marked do not contact." }), { status: 409 });
        await act(async () => root.render(<LeadDetail lead={lead} />));
        await act(async () => button().click());
        expect(vi.mocked(toast.error).mock.calls).toEqual([["This lead is marked do not contact."]]);
        expect(toast.success).not.toHaveBeenCalled();
    });

    it("cannot be pressed without a profile", async () => {
        await act(async () => root.render(<LeadDetail lead={{ ...lead, linkedIn: "" }} />));
        expect(button().disabled).toBe(true);
    });
});
