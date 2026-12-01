// @vitest-environment jsdom
import { act, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import AiMaskingSection from "./AiMaskingSection";
import EdgeNodePairingSection from "./EdgeNodePairingSection";

let container: HTMLDivElement;
let root: Root;
beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
});
afterEach(() => {
    act(() => root.unmount());
    container.remove();
    vi.unstubAllGlobals();
});
const show = (element: ReactElement) => act(() => root.render(element));
const button = (label: string) => [...container.querySelectorAll("button")].find((b) => b.textContent === label);
const press = async (label: string) => act(async () => { button(label)!.click(); });
const text = (role: string) => container.querySelector(`[role='${role}']`)?.textContent ?? "";
const answer = (ok: boolean, body: unknown) => {
    const fetchMock = vi.fn().mockResolvedValue({ ok, json: async () => body });
    vi.stubGlobal("fetch", fetchMock);
    return fetchMock;
};

describe("masking in setup", () => {
    it("offers no switch to a workspace that has not bought it", () => {
        show(<AiMaskingSection apiBase="/api" purchased={false} initiallyOn={false} />);
        expect(container.querySelector("button")).toBeNull();
        expect(container.querySelector("a")!.textContent).toBe("ask us to add it");
    });

    it("shows when the add-on ends once notice has been given, and nothing about it before", () => {
        show(<AiMaskingSection apiBase="/api" purchased initiallyOn endsAt={null} />);
        expect(container.textContent).not.toContain("This add-on ends on");
        show(<AiMaskingSection apiBase="/api" purchased initiallyOn endsAt="2026-12-16T06:00:00Z" />);
        expect(container.textContent).toContain("This add-on ends on");
        show(<EdgeNodePairingSection apiBase="/api" purchased paired pairingStatus="ONLINE" endsAt="2026-12-16T06:00:00Z" />);
        expect(container.textContent).toContain("This add-on ends on");
    });

    it("turns it on for a workspace that bought it, sending only that setting", async () => {
        const fetchMock = answer(true, {});
        show(<AiMaskingSection apiBase="/api/" purchased initiallyOn={false} />);
        await press("Turn on");
        expect(text("status")).toBe("On for this workspace.");
        expect(fetchMock.mock.calls[0]![0]).toBe("/api/settings/governance");
        expect(JSON.parse(fetchMock.mock.calls[0]![1].body)).toEqual({ maskAiPersonalData: true });
    });

    it("keeps showing off, with the reason, when the server refuses", async () => {
        answer(false, { error: "Hiding personal data from AI models is a paid add-on." });
        show(<AiMaskingSection apiBase="/api" purchased initiallyOn={false} />);
        await press("Turn on");
        expect(text("alert")).toContain("paid add-on");
        expect(text("status")).not.toContain("On for");
    });

    it("can still be turned off after the add-on ends", () => {
        show(<AiMaskingSection apiBase="/api" purchased={false} initiallyOn />);
        expect(button("Turn off")).toBeTruthy();
    });
});

describe("edge node in setup", () => {
    it("offers no pairing to a workspace that has not bought it", () => {
        show(<EdgeNodePairingSection apiBase="/api" purchased={false} paired={false} pairingStatus="not_configured" />);
        expect(container.querySelector("button, input")).toBeNull();
        expect(container.querySelector("a")!.textContent).toBe("ask us to add it");
    });

    it("needs an address, then shows the node's own key once", async () => {
        const fetchMock = answer(true, { nodeApiKey: "key-of-this-node" });
        show(<EdgeNodePairingSection apiBase="/api" purchased paired={false} pairingStatus="not_configured" />);
        const fill = (el: Element, value: string) => act(() => {
            const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
            Object.getOwnPropertyDescriptor(proto, "value")!.set!.call(el, value);
            el.dispatchEvent(new Event("input", { bubbles: true }));
        });
        const [fingerprint, address] = [...container.querySelectorAll("input")];
        fill(fingerprint!, "fp");
        fill(container.querySelector("textarea")!, "pem");
        expect(button("Pair node")!.disabled).toBe(true);
        fill(address!, "https://edge.acme.test");
        await press("Pair node");
        expect(JSON.parse(fetchMock.mock.calls[0]![1].body)).toEqual({ hardwareFingerprint: "fp", publicKey: "pem", endpoint: "https://edge.acme.test" });
        expect(text("status")).toContain("key-of-this-node");
    });
});
