// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";

const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock("sonner", () => ({ toast }));
vi.mock("@/lib/api/browserBase", () => ({ getBrowserApiBase: () => "/api", getBrowserApiUrl: (path: string) => path }));
vi.mock("@/components/dashboard/SectionTabs", () => ({ useLiveFeatureKeys: () => new Set() }));
vi.mock("@/components/setup/SetupIntro", () => ({ SetupIntro: () => null }));
vi.mock("@/components/setup/HourglassBuddy", () => ({ HourglassBuddy: () => null }));

import SetupWizardPage from "./page";

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

const status = (counts: { leadCount: number; campaignCount: number }) => ({
    hasAccount: true, isEmailVerified: true, aiConfig: {}, branding: {}, teamName: "Team", ...counts,
});

// Opens quick start, goes to its last step (Campaign Plan) and finishes it. `after` is what the refresh on finish returns.
async function finishQuickStart(after: { leadCount: number; campaignCount: number } | "fails") {
    let loads = 0;
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
        if (!url.endsWith("/setup/status")) return { ok: true, status: 200, json: async () => ({ mailboxes: [] }) };
        loads += 1;
        if (loads > 1 && after === "fails") return { ok: false, status: 500, json: async () => ({}) };
        const counts = loads > 1 && after !== "fails" ? after : { leadCount: 0, campaignCount: 0 };
        return { ok: true, status: 200, json: async () => status(counts) };
    }));
    const container = document.body.appendChild(document.createElement("div"));
    const root = createRoot(container);
    await act(async () => root.render(<SetupWizardPage />));
    const step = [...container.querySelectorAll("button")].find((b) => b.textContent?.includes("Campaign Plan"))!;
    await act(async () => step.click());
    await act(async () => { container.querySelector("form")!.requestSubmit(); });
    const result = { text: container.textContent ?? "", alert: container.querySelector('[role="alert"]')?.textContent ?? "" };
    act(() => root.unmount());
    container.remove();
    return result;
}

describe("Setup quick start finish", () => {
    afterEach(() => { vi.unstubAllGlobals(); toast.success.mockClear(); });

    it.each([
        [{ leadCount: 0, campaignCount: 1 }, "Add at least one lead first"],
        [{ leadCount: 1, campaignCount: 0 }, "Create a campaign first"],
    ])("is not done while something is missing: %o", async (counts, message) => {
        const { alert } = await finishQuickStart(counts);

        expect(alert).toContain(message);
        expect(toast.success).not.toHaveBeenCalled();
    });

    it("is not done when the status refresh fails", async () => {
        const { text } = await finishQuickStart("fails");

        expect(text).toContain("Retry setup");
        expect(toast.success).not.toHaveBeenCalled();
    });

    it("is done once a lead and a campaign exist", async () => {
        await finishQuickStart({ leadCount: 1, campaignCount: 1 });

        expect(toast.success).toHaveBeenCalledWith(expect.stringContaining("Quick start done"));
    });
});

describe("Setup quick start / all steps toggle", () => {
    afterEach(() => { vi.unstubAllGlobals(); window.history.pushState({}, "", "/"); });

    it("keeps the step on screen when switching back to all steps", async () => {
        window.history.pushState({}, "", "/setup?step=3");
        vi.stubGlobal("fetch", vi.fn(async (url: string) => ({
            ok: true, status: 200,
            json: async () => (url.endsWith("/setup/status") ? status({ leadCount: 0, campaignCount: 0 }) : { mailboxes: [] }),
        })));
        const container = document.body.appendChild(document.createElement("div"));
        const root = createRoot(container);
        await act(async () => root.render(<SetupWizardPage />));
        const title = () => container.querySelector("h2")?.textContent;
        const toggle = (label: string) => act(async () => [...container.querySelectorAll("button")].find((b) => b.textContent === label)!.click());
        expect(title()).toBe("Sending Mailbox");

        await toggle("Back to quick start");
        expect(title()).toBe("Launch Brief"); // quick start has no mailbox step
        await toggle("Show all setup steps");
        expect(title()).toBe("Launch Brief");

        act(() => root.unmount());
        container.remove();
    });
});

describe("Message Voice step", () => {
    afterEach(() => { vi.unstubAllGlobals(); window.history.pushState({}, "", "/"); });

    it("saves the rules the writer must follow", async () => {
        window.history.pushState({}, "", "/setup?step=5");
        const saved: any[] = [];
        vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
            if (url.endsWith("/setup/save")) saved.push(JSON.parse(String(init?.body)));
            return { ok: true, status: 200, json: async () => (url.endsWith("/setup/status") ? status({ leadCount: 0, campaignCount: 0 }) : { mailboxes: [] }) };
        }));
        const container = document.body.appendChild(document.createElement("div"));
        const root = createRoot(container);
        await act(async () => root.render(<SetupWizardPage />));
        const box = [...container.querySelectorAll("label")].find((el) => el.textContent?.startsWith("Rules to follow"))!.querySelector("textarea")!;
        await act(async () => {
            Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(box, "Never promise a delivery date");
            box.dispatchEvent(new Event("input", { bubbles: true }));
        });
        await act(async () => { container.querySelector("form")!.requestSubmit(); });

        expect(saved.at(-1)).toMatchObject({ step: 5, data: { constraints: "Never promise a delivery date" } });
        act(() => root.unmount());
        container.remove();
    });
});
