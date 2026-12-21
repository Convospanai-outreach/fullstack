// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/api/browserBase", () => ({ getBrowserApiUrl: (path: string) => path }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));

const usage = vi.hoisted(() => ({ current: undefined as unknown }));
vi.mock("swr", () => ({
    default: (url: string) => ({ data: url === "/billing/usage" ? usage.current : undefined, isLoading: false }),
}));

import BillingPage from "./page";

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

async function render(data: unknown) {
    usage.current = data;
    const container = document.createElement("div");
    const root = createRoot(container);
    await act(async () => root.render(<BillingPage />));
    const buy = [...container.querySelectorAll("button")].find((b) => b.textContent?.includes("Purchase More"))!;
    const text = container.textContent ?? "";
    const disabled = buy.disabled;
    act(() => root.unmount());
    return { text, disabled };
}

describe("Billing page balance", () => {
    it("shows no figure and no purchase when the balance is not available", async () => {
        const { text, disabled } = await render({ error: "Insufficient permissions" });

        expect(text).toContain("— remaining");
        expect(disabled).toBe(true);
    });

    it("shows a zero balance and allows a purchase", async () => {
        const { text, disabled } = await render({ balance: 0, history: [] });

        expect(text).toContain("0 remaining");
        expect(disabled).toBe(false);
    });
});

describe("Billing page actions", () => {
    async function renderPage() {
        const container = document.createElement("div");
        const root = createRoot(container);
        await act(async () => root.render(<BillingPage />));
        return { container, done: () => act(() => root.unmount()) };
    }

    it("has no payment-method button, as there is no card to update", async () => {
        const { container, done } = await renderPage();
        expect(container.textContent).not.toContain("Update Payment Method");
        done();
    });

    it("sends Talk to Sales to the site's contact page", async () => {
        const { container, done } = await renderPage();
        const link = [...container.querySelectorAll("a")].find((a) => a.textContent?.includes("Talk to Sales"));
        expect(link?.getAttribute("href")).toMatch(/\/contact$/);
        done();
    });
});
