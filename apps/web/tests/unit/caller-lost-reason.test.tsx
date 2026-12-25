// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import CallerPage from "../../src/app/(dashboard)/caller/page";

const { toast } = vi.hoisted(() => ({ toast: { error: vi.fn() } }));
vi.mock("sonner", () => ({ toast }));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const item = (id: string, fullName: string) => ({ id: `queue-${id}`, status: "IN_PROGRESS", lead: { id, fullName, company: "Acme", email: `${id}@example.com`, phone: "", threads: [] } });
let container: HTMLDivElement;
let root: Root;
let saved: Array<Record<string, unknown>>;
let status: number;

const button = (label: string) => [...container.querySelectorAll("button")].find((el) => el.textContent?.trim() === label)!;
const click = async (el: HTMLElement) => { await act(async () => { el.click(); }); };
const reason = () => [...container.querySelectorAll("label")].find((label) => label.textContent === "Reason, if not interested")!.control as HTMLSelectElement;
const pick = (value: string) => act(() => {
    Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value")!.set!.call(reason(), value);
    reason().dispatchEvent(new Event("change", { bubbles: true }));
});
const open = (name: string) => click([...container.querySelectorAll<HTMLElement>(".cursor-pointer")].find((el) => el.textContent?.includes(name))!);

beforeEach(async () => {
    saved = [];
    status = 200;
    vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
        if (init?.method === "POST") {
            saved.push(JSON.parse(String(init.body)));
            return new Response("{}", { status });
        }
        if (url.includes("/caller/brief")) return new Response("{}", { status: 500 });
        return new Response(JSON.stringify({ assigned: [item("a", "Asha Rao"), item("b", "Bela Shah")], pool: [] }));
    }));
    container = document.body.appendChild(document.createElement("div"));
    root = createRoot(container);
    await act(async () => { root.render(<CallerPage />); });
});
afterEach(() => {
    act(() => root.unmount());
    container.remove();
    vi.unstubAllGlobals();
});

describe("why a lead said no, on the caller screen", () => {
    it("is optional: Not Interested stays one click", async () => {
        expect([...reason().options].map((option) => option.textContent)).toEqual([
            "Not given", "Price", "No budget", "Bad timing", "Chose a competitor", "Already has a solution", "Not a fit", "No response", "Other",
        ]);
        await click(button("Not Interested"));
        expect(saved).toEqual([{ action: "complete", leadId: "a", outcome: "CLOSED", notes: "" }]);
    });

    it("is sent with Not Interested", async () => {
        pick("NO_BUDGET");
        await click(button("Not Interested"));
        expect(saved).toEqual([{ action: "complete", leadId: "a", outcome: "CLOSED", notes: "", lostReason: "NO_BUDGET" }]);
    });

    it.each(["Meeting Booked", "Callback Needed", "Left Voicemail"])("is not sent with %s", async (label) => {
        pick("PRICE");
        await click(button(label));
        expect(saved).toHaveLength(1);
        expect(saved[0]).not.toHaveProperty("lostReason");
    });

    it("is cleared when another lead is opened, and after the call is saved", async () => {
        pick("PRICE");
        await open("Bela Shah");
        expect(reason().value).toBe("");
        pick("PRICE");
        await click(button("Not Interested"));
        await open("Asha Rao");
        expect(reason().value).toBe("");
    });

    it("stays when the call could not be saved, so nothing has to be chosen again", async () => {
        status = 500;
        pick("PRICE");
        await click(button("Not Interested"));
        expect(toast.error).toHaveBeenCalledWith("Failed to log call outcome");
        expect(reason().value).toBe("PRICE");
    });
});
