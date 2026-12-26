// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { SWRConfig } from "swr";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock("sonner", () => ({ toast }));
vi.mock("next/navigation", () => ({
    useRouter: () => ({ replace: vi.fn(), push: vi.fn() }),
    useSearchParams: () => new URLSearchParams("reply=msg-1"),
}));
vi.mock("@/app/(dashboard)/approvals/page", () => ({ default: () => null }));

import InboxPage from "@/app/(dashboard)/inbox/page";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });
const LOST = { replyOutcome: "not_interested", pipelineState: "CLOSED_LOST", lostReason: null, lostNote: null };

describe("inbox: why a lead said no", () => {
    let container: HTMLDivElement;
    let root: Root;
    let lead: Record<string, unknown>;
    let answer: () => Response | Promise<Response>;
    const fetchMock = vi.fn();
    const settle = async () => { for (let i = 0; i < 3; i++) await act(async () => new Promise((r) => setTimeout(r, 0))); };
    const button = (label: string) => [...container.querySelectorAll("button")].find((b) => b.textContent === label)!;
    const select = () => container.querySelector<HTMLSelectElement>("#inbox-lost-reason");
    const note = () => container.querySelector<HTMLInputElement>("#inbox-lost-note");
    const type = async (field: HTMLSelectElement | HTMLInputElement, value: string) => act(async () => {
        const proto = field instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
        Object.getOwnPropertyDescriptor(proto, "value")!.set!.call(field, value);
        field.dispatchEvent(new Event(field instanceof HTMLSelectElement ? "change" : "input", { bubbles: true }));
    });
    const posts = (path: string) => fetchMock.mock.calls.filter(([url, init]) => init?.method === "POST" && url === `/api/proxy/inbox/replies/msg-1/${path}`).map(([, init]) => JSON.parse(init.body));
    const render = async (saved: Record<string, unknown>, suggestion: unknown = null) => {
        lead = saved;
        fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
            if (url.endsWith("/mark")) { lead = LOST; return json(200, { leadId: "lead-1" }); }
            if (init?.method === "POST") return answer();
            if (url.startsWith("/api/proxy/inbox?")) {
                const reply = {
                    id: "msg-1", leadId: "lead-1", leadName: "Ravi Kumar", company: "Acme", email: "ravi@acme.test", platform: "LINKEDIN",
                    outcome: lead["replyOutcome"], pipelineState: lead["pipelineState"], lostAt: lead["pipelineState"] === "CLOSED_LOST" ? "2026-11-01T10:00:00.000Z" : null,
                    createdAt: "2026-12-01T10:00:00.000Z", suggestion, subject: null, campaignName: null, sequenceName: null, snippet: "No thanks",
                    handle: null, replyWindowEndsAt: null, isRead: true, sentimentScore: null,
                };
                return json(200, { replies: { items: [reply], page: 1, limit: 20, total: 1 }, meetings: [], counts: { unreadReplies: 0, openNudges: 0, meetingsToday: 0 } });
            }
            if (url.startsWith("/api/proxy/inbox/thread/")) return json(200, { lead: { id: "lead-1", fullName: "Ravi Kumar", company: "Acme", email: null, ...lead }, messages: [] });
            return json(404, { error: "not mocked" });
        });
        await act(async () => root.render(<SWRConfig value={{ provider: () => new Map(), dedupingInterval: 0, focusThrottleInterval: 0 }}><InboxPage /></SWRConfig>));
        await settle();
        expect(container.querySelector("h3")?.textContent).toBe("Ravi Kumar");
    };

    const refreshWith = async (saved: Record<string, unknown>) => {
        lead = { ...lead, ...saved };
        await act(async () => { window.dispatchEvent(new Event("focus")); });
        await settle();
    };

    beforeEach(() => {
        container = document.createElement("div");
        document.body.appendChild(container);
        root = createRoot(container);
        vi.clearAllMocks();
        vi.stubGlobal("fetch", fetchMock);
        answer = () => json(200, { leadId: "lead-1" });
    });
    afterEach(() => {
        act(() => root.unmount());
        container.remove();
        vi.unstubAllGlobals();
    });

    it("asks why only after Not interested is saved, which stays one click", async () => {
        await render({ ...LOST, replyOutcome: null, pipelineState: "HOT" });
        expect(select()).toBeNull();
        await act(async () => button("Not interested").click());
        await settle();
        expect(posts("mark")).toEqual([{ outcome: "not_interested" }]);
        expect(select()!.value).toBe("");
        expect(button("Save reason").disabled).toBe(true);
    });

    it("saves the reason picked", async () => {
        await render(LOST);
        await type(select()!, "PRICE");
        expect(note()).toBeNull();
        await act(async () => button("Save reason").click());
        await settle();
        expect(posts("lost-reason")).toEqual([{ reason: "PRICE" }]);
        expect(toast.success).toHaveBeenCalledWith("Reason saved.");
    });

    it("takes a few words with Other", async () => {
        await render(LOST);
        await type(select()!, "OTHER");
        await type(note()!, "Moved abroad");
        await act(async () => button("Save reason").click());
        await settle();
        expect(posts("lost-reason")).toEqual([{ reason: "OTHER", note: "Moved abroad" }]);
    });

    it("shows the reason saved earlier", async () => {
        await render({ ...LOST, lostReason: "OTHER", lostNote: "Moved abroad" });
        expect(select()!.value).toBe("OTHER");
        expect(note()!.value).toBe("Moved abroad");
    });

    it("labels the note and says how long it can be", async () => {
        await render({ ...LOST, lostReason: "OTHER" });
        expect(container.querySelector('label[for="inbox-lost-note"]')?.textContent).toBe("The reason, in a few words");
        expect(document.getElementById(note()!.getAttribute("aria-describedby")!)?.textContent).toBe("Optional. Up to 200 characters.");
    });

    it("follows a reason a teammate saves while the form is untouched", async () => {
        await render(LOST);
        await refreshWith({ lostReason: "PRICE" });
        expect(select()!.value).toBe("PRICE");
        expect(container.textContent).not.toContain("Someone else saved");
    });

    it("keeps your choice and says so when a teammate saved another reason meanwhile", async () => {
        await render(LOST);
        await type(select()!, "BAD_TIMING");
        await refreshWith({ lostReason: "PRICE" });
        expect(select()!.value).toBe("BAD_TIMING");
        expect(container.textContent).toContain("Someone else saved “Price” meanwhile. Saving replaces it.");
    });

    it("shows the saved reason, with no warning, after your own save", async () => {
        answer = () => { lead = { ...lead, lostReason: "PRICE" }; return json(200, { leadId: "lead-1" }); };
        await render(LOST);
        await type(select()!, "PRICE");
        await act(async () => button("Save reason").click());
        await settle();
        expect(select()!.value).toBe("PRICE");
        expect(container.textContent).not.toContain("Someone else saved");
        await refreshWith({ lostReason: "NO_BUDGET" });
        expect(select()!.value).toBe("NO_BUDGET");
    });

    it("locks the fields while saving, so a newer edit is not lost", async () => {
        let finish = (_: Response) => {};
        answer = () => new Promise((resolve) => { finish = resolve; });
        await render({ ...LOST, lostReason: "OTHER" });
        await type(note()!, "Moved abroad");
        await act(async () => button("Save reason").click());
        expect([select()!.disabled, note()!.disabled]).toEqual([true, true]);
        await act(async () => finish(json(200, { leadId: "lead-1" })));
        await settle();
        expect([select()!.disabled, note()!.disabled]).toEqual([false, false]);
    });

    it("says why it was not saved and keeps the choice", async () => {
        answer = () => json(409, { error: "This lead is no longer lost." });
        await render(LOST);
        await type(select()!, "PRICE");
        await act(async () => button("Save reason").click());
        await settle();
        expect(toast.error).toHaveBeenCalledWith("This lead is no longer lost.");
        expect(select()!.value).toBe("PRICE");
        expect(button("Save reason").disabled).toBe(false);
    });

    it.each([
        ["the deal is won", { ...LOST, pipelineState: "CLOSED_WON" }],
        ["the reply was from the wrong person", { ...LOST, replyOutcome: "wrong_person" }],
    ])("does not ask when %s", async (_, saved) => {
        await render(saved);
        expect(select()).toBeNull();
    });

    it("does not ask while it offers to reopen a lead who wrote back interested", async () => {
        await render(LOST, { classification: "INTERESTED", suggestedOutcome: "interested", askedNotToContact: false, confidence: 0.9, reasoning: null, suggestedReply: null });
        expect(button("Reopen as Hot")).toBeDefined();
        expect(select()).toBeNull();
    });
});
