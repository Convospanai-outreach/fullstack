// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CAPSULE_ACTIONS, ContextCapsule } from "../../src/components/approvals/ContextCapsule";

let container: HTMLDivElement;
let root: Root;
const DAY = 86_400_000;
const context = (over: Record<string, unknown> = {}) => ({
    lead: { name: "Priya Nair", company: "Fieldstone", jobTitle: "COO" },
    channel: "EMAIL",
    history: { emailsSent: 2, opened: 1, clicked: 0, replies: 1, lastTouchAt: new Date(Date.now() - 2 * DAY).toISOString() },
    lastReply: { at: new Date(Date.now() - 2 * DAY).toISOString(), channel: "EMAIL", text: "Send pricing for 10 seats.", outcome: "interested" },
    timeline: [{ at: new Date(Date.now() - 2 * DAY).toISOString(), channel: "EMAIL", kind: "inbound", text: "Send pricing for 10 seats." }],
    icp: { name: "Indian SaaS COOs", industries: ["SaaS"], roles: ["COO"], size: null, markets: ["India"] },
    personality: { discType: "Di", archetype: "Driver", guidance: "Be brief and direct." },
    crystalConfigured: true,
    summary: null,
    ...over,
});
// Answers by URL and method, so a request to the wrong place fails loudly.
let routes: Record<string, { status: number; body: unknown }[]>;
const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
    const key = `${init?.method ?? "GET"} ${url}`;
    const next = routes[key]?.shift();
    if (!next) throw new Error(`unexpected ${key}`);
    return { ok: next.status < 300, status: next.status, json: async () => next.body };
});
const BASE = "/api/proxy/approvals/ap-1/context";
const button = (start: string) => [...container.querySelectorAll("button")].find((b) => b.textContent?.startsWith(start));
const press = async (start: string) => act(async () => button(start)!.click());

beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    routes = {};
    fetchMock.mockClear();
    vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => {
    act(() => root.unmount());
    container.remove();
    vi.unstubAllGlobals();
});
const show = async (over: Record<string, unknown> = {}) => {
    routes[`GET ${BASE}`] = [{ status: 200, body: context(over) }];
    act(() => root.render(<ContextCapsule approvalId="ap-1" />));
};

describe("the context capsule", () => {
    it("is collapsed with a visible nudge, and loads nothing until opened", async () => {
        await show();
        expect(container.textContent).toContain("Context before you approve");
        expect(container.textContent).toContain("Read the conversation, the ICP and this person's personality first.");
        expect(button("Context before")!.getAttribute("aria-expanded")).toBe("false");
        expect(fetchMock).not.toHaveBeenCalled();
    });

    it("opens to the conversation, the ICP and the personality", async () => {
        await show();
        await press("Context before");
        expect(fetchMock).toHaveBeenCalledWith(BASE, undefined);
        const text = container.textContent!;
        expect(text).toContain("2 emails sent · 1 opened · 0 clicked · 1 reply · last contact 2 days ago");
        expect(text).toContain("“Send pricing for 10 seats.”");
        expect(text).toContain("marked Interested");
        expect(text).toContain("Indian SaaS COOs · Industries: SaaS · Roles: COO · Markets: India");
        expect(text).toContain("Driver · DISC Di");
        expect(text).toContain("Be brief and direct.");
        // Closing and opening again does not fetch twice.
        await press("Context before");
        await press("Context before");
        expect(fetchMock).toHaveBeenCalledTimes(1);
    });

    it("makes the AI summary only when asked, and says it uses credits", async () => {
        await show();
        await press("Context before");
        expect(button("Summarise with AI")!.textContent).toContain("uses credits");
        routes[`POST ${BASE}/summary`] = [{ status: 200, body: { text: "- Wants pricing for 10 seats.", at: new Date().toISOString() } }];
        await press("Summarise with AI");
        expect(container.textContent).toContain("- Wants pricing for 10 seats.");
        expect(button("Summarise with AI")).toBeUndefined();
    });

    it("shows why a summary failed", async () => {
        await show();
        await press("Context before");
        routes[`POST ${BASE}/summary`] = [{ status: 402, body: { error: "Not enough credits for an AI summary." } }];
        await press("Summarise with AI");
        expect(container.textContent).toContain("Not enough credits for an AI summary.");
    });

    it("looks up a missing personality, then shows it", async () => {
        await show({ personality: null });
        await press("Context before");
        routes[`POST ${BASE}/personality`] = [{ status: 200, body: { state: "found" } }];
        routes[`GET ${BASE}`] = [{ status: 200, body: context() }];
        await press("Look up personality");
        expect(container.textContent).toContain("Driver · DISC Di");
    });

    it.each<[string, number, unknown, string]>([
        ["still working", 202, { state: "pending" }, "Crystal is still working on this profile."],
        ["unknown to Crystal", 200, { state: "not_found" }, "Crystal has no profile for this person."],
    ])("says when Crystal is %s", async (_name, status, body, message) => {
        await show({ personality: null });
        await press("Context before");
        routes[`POST ${BASE}/personality`] = [{ status, body }];
        await press("Look up personality");
        expect(container.textContent).toContain(message);
    });

    it("offers no paid lookup when the team has no Crystal key", async () => {
        await show({ personality: null, crystalConfigured: false });
        await press("Context before");
        expect(button("Look up personality")).toBeUndefined();
        expect(container.querySelector("a[href='/settings/crystal-knows']")).not.toBeNull();
    });

    it("says plainly when there is no reply, ICP or context", async () => {
        await show({ lastReply: null, icp: null });
        await press("Context before");
        expect(container.textContent).toContain("They have not replied yet.");
        expect(container.textContent).toContain("This campaign has no saved ICP.");

        // Each approval card is keyed by its id on the page, so a new approval gets a fresh capsule.
        act(() => root.render(<ContextCapsule key="ap-2" approvalId="ap-2" />));
        routes["GET /api/proxy/approvals/ap-2/context"] = [{ status: 404, body: { error: "No context" } }];
        await press("Context before");
        expect(container.textContent).toContain("No context is available for this approval.");
    });

    it("is shown for outreach messages only", () => {
        expect([...CAPSULE_ACTIONS].sort()).toEqual(["MESSAGE_SEND", "SEND_EMAIL_DRAFT"]);
    });
});
