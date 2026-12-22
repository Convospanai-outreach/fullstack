// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import ApprovalsPage from "../../src/app/(dashboard)/approvals/page";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));

const row = (id: string, reason: string) => ({
    id, actionType: "MESSAGE_SEND", entityType: "Lead", entityId: "l-" + id, status: "PENDING", tier: "QUEUED", reason,
    payload: { subject: "Hi " + id, body: "Body " + id, recipient: id + "@x.com" },
    requester: { name: "A", email: "a@x.com", image: "" }, createdAt: new Date().toISOString(),
});
const FLAG = "AI-written email states a number, link or address that is not in the lead or campaign data. Check it before sending.";

let container: HTMLDivElement;
let root: Root;
let requests: ReturnType<typeof row>[];

beforeEach(() => {
    vi.useFakeTimers();
    requests = [row("a", "AI-written email message waiting for review"), row("b", FLAG), row("c", "AI-written email message waiting for review")];
    vi.stubGlobal("fetch", vi.fn(async (url: string) => ({
        ok: true, status: 200,
        json: async () => (String(url).includes("/breaker") ? { state: "CLOSED" } : { requests, needsAttention: [] }),
    }) as Response));
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
});
afterEach(async () => {
    await act(async () => { root.unmount(); });
    container.remove();
    vi.unstubAllGlobals();
    vi.useRealTimers();
});

describe("approvals page held drafts", () => {
    it("shows why a flagged email is held, and leaves it out of bulk select", async () => {
        await act(async () => { root.render(<ApprovalsPage />); });
        await act(async () => { await Promise.resolve(); });
        expect(container.textContent).toContain("Held for a check.");
        expect(container.textContent).toContain("not in the lead or campaign data");
        expect(container.textContent).toContain("Select all messages (2)");
    });

    it("picks up a new approval within 30 seconds without a reload", async () => {
        await act(async () => { root.render(<ApprovalsPage />); });
        await act(async () => { await Promise.resolve(); });
        expect(container.textContent).not.toContain("Hi d");
        requests = [...requests, row("d", "AI-written email message waiting for review")];
        await act(async () => { await vi.advanceTimersByTimeAsync(30_000); });
        expect(container.textContent).toContain("Hi d");
    });
});

describe("approvals page keyboard", () => {
    const press = async (key: string, target: EventTarget = document.body) => {
        await act(async () => { target.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true })); });
        await act(async () => { await Promise.resolve(); });
    };
    const posts = () => (fetch as any).mock.calls.filter(([, init]: any[]) => init?.method === "POST");

    it("J moves to the next message, R rejects the focused one, and typing in a box does nothing", async () => {
        await act(async () => { root.render(<ApprovalsPage />); });
        await act(async () => { await Promise.resolve(); });
        await press("j");
        await press("j");
        expect(container.querySelector('[aria-current="true"]')?.textContent).toContain("Hi b");
        const box = document.createElement("textarea");
        document.body.appendChild(box);
        await press("r", box);
        expect(posts()).toHaveLength(0);
        vi.stubGlobal("confirm", vi.fn(() => true));
        await press("r");
        expect(posts()).toHaveLength(1);
        expect(posts()[0][0]).toContain("/api/approvals/b");
        expect(JSON.parse(posts()[0][1].body).action).toBe("REJECT");
        box.remove();
    });

    it("A asks before sending, and sends nothing when you say no", async () => {
        vi.stubGlobal("confirm", vi.fn(() => false));
        await act(async () => { root.render(<ApprovalsPage />); });
        await act(async () => { await Promise.resolve(); });
        await press("j");
        await press("a");
        expect(posts()).toHaveLength(0);
        vi.stubGlobal("confirm", vi.fn(() => true));
        await press("a");
        expect(posts()).toHaveLength(1);
        expect(JSON.parse(posts()[0][1].body).action).toBe("APPROVE");
    });

    it("sends the edited text when you edit with E and then approve with A", async () => {
        vi.stubGlobal("confirm", vi.fn(() => true));
        await act(async () => { root.render(<ApprovalsPage />); });
        await act(async () => { await Promise.resolve(); });
        await press("j");
        await press("e");
        const area = container.querySelector("textarea") as HTMLTextAreaElement;
        expect(area).toBeTruthy();
        await act(async () => {
            Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(area, "Edited body");
            area.dispatchEvent(new Event("input", { bubbles: true }));
        });
        await press("a");
        expect(posts()).toHaveLength(1);
        expect(JSON.parse(posts()[0][1].body)).toMatchObject({ action: "APPROVE", body: "Edited body" });
    });

    it("R asks before rejecting, and rejects nothing when you say no", async () => {
        vi.stubGlobal("confirm", vi.fn(() => false));
        await act(async () => { root.render(<ApprovalsPage />); });
        await act(async () => { await Promise.resolve(); });
        await press("j");
        await press("r");
        expect(posts()).toHaveLength(0);
    });

    it("J scrolls the focused message into view", async () => {
        const scrollIntoView = vi.fn();
        (Element.prototype as { scrollIntoView?: unknown }).scrollIntoView = scrollIntoView;
        await act(async () => { root.render(<ApprovalsPage />); });
        await act(async () => { await Promise.resolve(); });
        await press("j");
        expect(scrollIntoView).toHaveBeenCalled();
        expect(document.activeElement?.getAttribute("aria-current")).toBe("true");
    });

    it("keys still work under the non-modal cookie banner, but not under a real dialog", async () => {
        await act(async () => { root.render(<ApprovalsPage />); });
        await act(async () => { await Promise.resolve(); });
        const banner = document.createElement("div");
        banner.setAttribute("role", "dialog");
        banner.setAttribute("data-nonmodal", "true");
        document.body.appendChild(banner);
        await press("j");
        expect(container.querySelector('[aria-current="true"]')?.textContent).toContain("Hi a");
        banner.removeAttribute("data-nonmodal");
        await press("j");
        expect(container.querySelector('[aria-current="true"]')?.textContent).toContain("Hi a");
        banner.remove();
    });
});
