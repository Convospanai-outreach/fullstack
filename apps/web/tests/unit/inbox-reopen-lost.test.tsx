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
const looks = (suggestedOutcome: string | null, classification: string) =>
    ({ classification, suggestedOutcome, askedNotToContact: false, confidence: 0.9, reasoning: null, suggestedReply: null });
const wroteBack = {
    id: "msg-1", leadId: "lead-1", leadName: "Ravi Kumar", company: "Acme", email: "ravi@acme.test", platform: "LINKEDIN",
    // The answer that closed the lead stays on it when the lead writes again.
    outcome: "not_interested", pipelineState: "CLOSED_LOST", lostAt: "2026-11-01T10:00:00.000Z", createdAt: "2026-12-01T10:00:00.000Z",
    suggestion: looks("interested", "INTERESTED"),
    subject: null, campaignName: null, sequenceName: null, snippet: "Let's talk", handle: null, replyWindowEndsAt: null, isRead: true, sentimentScore: null,
};

describe("inbox: a lost lead writes back", () => {
    let container: HTMLDivElement;
    let root: Root;
    let reply: Record<string, unknown>;
    let answer: () => Response;
    const fetchMock = vi.fn();
    const settle = async () => { for (let i = 0; i < 3; i++) await act(async () => new Promise((r) => setTimeout(r, 0))); };
    const button = () => [...container.querySelectorAll("button")].find((b) => b.textContent === "Reopen as Hot");
    const render = async (overrides: Record<string, unknown> = {}) => {
        reply = { ...wroteBack, ...overrides };
        await act(async () => root.render(<SWRConfig value={{ provider: () => new Map(), dedupingInterval: 0 }}><InboxPage /></SWRConfig>));
        await settle();
        expect(container.querySelector("h3")?.textContent).toBe("Ravi Kumar");
    };

    beforeEach(() => {
        container = document.createElement("div");
        document.body.appendChild(container);
        root = createRoot(container);
        vi.clearAllMocks();
        vi.stubGlobal("fetch", fetchMock);
        answer = () => json(200, { success: true });
        fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
            if (init?.method === "PATCH") return answer();
            if (url.startsWith("/api/proxy/inbox?")) return json(200, { replies: { items: [reply], page: 1, limit: 20, total: 1 }, meetings: [], counts: { unreadReplies: 0, openNudges: 0, meetingsToday: 0 } });
            if (url.startsWith("/api/proxy/inbox/thread/")) return json(200, { lead: { id: "lead-1", fullName: "Ravi Kumar", company: "Acme", email: null, replyOutcome: reply["outcome"] }, messages: [] });
            return json(404, { error: "not mocked" });
        });
    });
    afterEach(() => {
        act(() => root.unmount());
        container.remove();
        vi.unstubAllGlobals();
    });

    it("lets a person reopen the lead as Hot, and the line goes away", async () => {
        await render();
        expect(container.textContent).toContain("This lead was closed as lost.");
        answer = () => { reply = { ...reply, pipelineState: "HOT", lostAt: null }; return json(200, { success: true }); };
        await act(async () => button()!.click());
        await settle();
        const [url, init] = fetchMock.mock.calls.find(([, i]) => i?.method === "PATCH")!;
        expect(url).toBe("/api/proxy/pipeline/leads/lead-1");
        expect(JSON.parse(init.body)).toEqual({ status: "HOT" });
        expect(toast.success).toHaveBeenCalledWith("Reopened as Hot.");
        expect(container.textContent).not.toContain("This lead was closed as lost.");
    });

    it("shows why it could not be reopened and keeps the button", async () => {
        answer = () => json(409, { error: "This lead is already won." });
        await render();
        await act(async () => button()!.click());
        await settle();
        expect(toast.error).toHaveBeenCalledWith("This lead is already won.");
        expect(button()!.disabled).toBe(false);
    });

    it("also offers it when a person marked the reply interested", async () => {
        await render({ outcome: "interested", suggestion: null });
        expect(button()).toBeDefined();
    });

    it.each([
        ["the lead is not lost", { pipelineState: "WARM", lostAt: null }],
        ["the reply is not an interested one", { suggestion: looks("not_interested", "NOT_INTERESTED") }],
        ["the reply was not read by the AI", { suggestion: null }],
        ["a person closed the lead after this reply", { lostAt: "2026-12-02T10:00:00.000Z" }],
    ])("does not offer it when %s", async (_, overrides) => {
        await render(overrides);
        expect(button()).toBeUndefined();
        expect(container.textContent).not.toContain("closed as lost");
    });
});
