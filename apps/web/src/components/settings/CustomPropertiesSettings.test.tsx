// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import CustomPropertiesSettings, { parseChoiceOptions } from "./CustomPropertiesSettings";

const PROPS = [
    { id: "p1", key: "budget", label: "Budget", type: "number", options: null },
    { id: "p2", key: "plan", label: "Plan", type: "choice", options: ["starter", "pro"] },
];

function jsonResponse(body: unknown, status = 200) {
    return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

describe("parseChoiceOptions", () => {
    it("splits on commas and new lines, trims, and drops empty entries", () => {
        expect(parseChoiceOptions(" starter, pro\n\nteam , ")).toEqual(["starter", "pro", "team"]);
    });
});

describe("CustomPropertiesSettings", () => {
    let container: HTMLDivElement;
    let root: Root;
    let fetchMock: ReturnType<typeof vi.fn>;

    beforeEach(() => {
        (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
        container = document.createElement("div");
        document.body.appendChild(container);
        root = createRoot(container);
        fetchMock = vi.fn(async (_url: string, init?: RequestInit) => {
            if (init?.method === "POST") return jsonResponse({ id: "p3", key: "city" }, 201);
            return jsonResponse({ properties: PROPS });
        });
        vi.stubGlobal("fetch", fetchMock);
    });

    afterEach(() => {
        act(() => root.unmount());
        container.remove();
        vi.unstubAllGlobals();
    });

    async function flush() {
        await act(async () => {
            await new Promise((resolve) => setTimeout(resolve, 0));
        });
    }

    it("lists the team's properties with their types", async () => {
        await act(async () => {
            root.render(<CustomPropertiesSettings />);
        });
        await flush();

        expect(fetchMock).toHaveBeenCalledWith("/api/proxy/settings/custom-properties", expect.anything());
        expect(container.textContent).toContain("Budget");
        expect(container.textContent).toContain("Plan");
    });

    describe("renaming", () => {
        const button = (label: string) => [...container.querySelectorAll("button")].find((b) => b.textContent === label)!;
        const input = () => container.querySelector<HTMLInputElement>('input[aria-label="New label for Budget"]');
        const patches = () => fetchMock.mock.calls.filter((call) => (call[1] as RequestInit | undefined)?.method === "PATCH");
        async function startWith(label: string) {
            await act(async () => root.render(<CustomPropertiesSettings />));
            await flush();
            await act(async () => button("Rename").click());
            await typeLabel(label);
        }
        const typeLabel = (label: string) => act(async () => {
            Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input()!, label);
            input()!.dispatchEvent(new Event("input", { bubbles: true }));
        });

        it("saves the new label, trimmed", async () => {
            await startWith("  Yearly budget ");
            await act(async () => button("Save").click());
            await flush();
            expect(patches()).toHaveLength(1);
            expect(patches()[0][0]).toBe("/api/proxy/settings/custom-properties/p1");
            expect(JSON.parse((patches()[0][1] as RequestInit).body as string)).toEqual({ label: "Yearly budget" });
            expect(input()).toBeNull();
        });

        it("saves nothing when the label is blank or unchanged", async () => {
            for (const label of ["   ", "Budget "]) {
                await startWith(label);
                await act(async () => button("Save").click());
                expect(patches()).toHaveLength(0);
            }
        });

        it("keeps the typed label when the server refuses it", async () => {
            await startWith("Plan");
            fetchMock.mockImplementationOnce(async () => jsonResponse({ error: "That label is taken" }, 409));
            await act(async () => button("Save").click());
            await flush();
            expect(input()!.value).toBe("Plan");
            expect(container.querySelector('[role="alert"]')?.textContent).toBe("That label is taken");
        });

        it("cannot start a second rename over the first", async () => {
            await startWith("Yearly");
            expect([...container.querySelectorAll("button")].filter((b) => b.textContent === "Rename").map((b) => b.disabled)).toEqual([true, true]);
        });

        it("keeps text typed while an earlier save was still running", async () => {
            await startWith("Yearly");
            let finish!: (res: Response) => void;
            fetchMock.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
            await act(async () => button("Save").click());
            await typeLabel("Yearly budget");
            await act(async () => finish(jsonResponse({})));
            await flush();
            expect(input()?.value).toBe("Yearly budget");
        });

        it("ends when its property is hidden, so others can be renamed", async () => {
            vi.spyOn(window, "confirm").mockReturnValueOnce(true);
            await startWith("Yearly");
            fetchMock.mockImplementation(async () => jsonResponse({ properties: [PROPS[1]] }));
            await act(async () => button("Hide").click());
            await flush();
            expect(container.textContent).not.toContain("budget");
            expect(button("Rename").disabled).toBe(false);
        });

        it("Escape puts the old label back", async () => {
            await startWith("Something else");
            await act(async () => { input()!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
            expect(input()).toBeNull();
            expect(document.activeElement).toBe(button("Rename"));
            expect(container.textContent).toContain("Budget");
            expect(patches()).toHaveLength(0);
        });
    });

    it("creates a property with the chosen type and its options", async () => {
        await act(async () => {
            root.render(<CustomPropertiesSettings />);
        });
        await flush();

        const form = container.querySelector("form#custom-property-form") as HTMLFormElement;
        const setValue = (name: string, value: string) => {
            const el = form.querySelector(`[name="${name}"]`) as HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;
            const proto = el instanceof HTMLSelectElement ? HTMLSelectElement.prototype : el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
            Object.getOwnPropertyDescriptor(proto, "value")!.set!.call(el, value);
            el.dispatchEvent(new Event(el instanceof HTMLSelectElement ? "change" : "input", { bubbles: true }));
        };
        await act(async () => {
            setValue("key", "city");
            setValue("label", "City");
            setValue("type", "choice");
        });
        await act(async () => {
            setValue("options", "Pune, Delhi");
        });
        await act(async () => {
            form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
        });
        await flush();

        const post = fetchMock.mock.calls.find((call) => (call[1] as RequestInit | undefined)?.method === "POST");
        expect(post).toBeDefined();
        expect(JSON.parse((post![1] as RequestInit).body as string)).toEqual({ key: "city", label: "City", type: "choice", options: ["Pune", "Delhi"] });
    });
});
