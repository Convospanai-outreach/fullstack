// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { toast } = vi.hoisted(() => ({ toast: { success: vi.fn(), error: vi.fn(), promise: vi.fn() } }));
vi.mock("sonner", () => ({ toast }));

import PipelinePage from "@/app/(dashboard)/pipeline/page";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });
const lead = (id: string, pipelineState: string, intentScore = 0) => ({ id, fullName: id, company: "Acme", pipelineState, intentScore, updatedAt: "2026-12-01T00:00:00Z" });

describe("pipeline board", () => {
    let container: HTMLDivElement;
    let root: Root;
    let quiet: { leadId: string; quietDays: number }[] | null;
    let saved: ReturnType<typeof lead>[];
    let max: number;
    let failing: string | null; // the stage the API could not read
    let boardAnswer: (() => Response) | null;
    let leadsWait: Promise<void> | null;
    let patch: () => Response;
    const fetchMock = vi.fn();
    const settle = async () => { for (let i = 0; i < 3; i++) await act(async () => new Promise((r) => setTimeout(r, 0))); };
    const card = (id: string) => [...container.querySelectorAll<HTMLElement>(".glass")].find((el) => el.textContent?.includes(id))!;

    beforeEach(async () => {
        container = document.createElement("div");
        document.body.appendChild(container);
        root = createRoot(container);
        vi.clearAllMocks();
        vi.stubGlobal("fetch", fetchMock);
        quiet = [{ leadId: "hot-quiet", quietDays: 21 }, { leadId: "warm-lead", quietDays: 30 }];
        saved = [lead("hot-quiet", "HOT", 0.2), lead("hot-active", "HOT"), lead("warm-lead", "WARM", 0.9)];
        max = 20_000;
        failing = null;
        boardAnswer = null;
        leadsWait = null;
        patch = () => json(409, { error: "This lead is already further along." });
        fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
            if (init?.method === "PATCH") return patch();
            const { pathname, searchParams } = new URL(url, "http://localhost");
            if (pathname.endsWith("/pipeline/board")) {
                // As apps/api/routes/pipeline/board/route.ts answers: for each stage as many of its leads as asked for, newest first, and how many there are.
                if (boardAnswer) return boardAnswer();
                const columns = Object.fromEntries(["COLD", "WARM", "HOT", "COORDINATING", "MEETING_CONFIRMED", "COMPLETED"].map((stage) => {
                    const found = saved.filter((l) => l.pipelineState === stage);
                    return [stage, stage === failing ? null : { leads: found.slice(0, Math.min(Number(searchParams.get(stage) ?? 100), max)), total: found.length }];
                }));
                const answer = json(200, { columns, max, stats: { totalValue: 5 }, quiet });
                await leadsWait;
                return answer;
            }
            if (url.includes("/pipeline/tasks")) return json(200, { data: [] });
            throw new Error(`unexpected request: ${url}`);
        });
    });
    afterEach(() => {
        act(() => root.unmount());
        container.remove();
        vi.unstubAllGlobals();
    });
    const render = async () => {
        await act(async () => root.render(<PipelinePage />));
        await settle();
    };

    const column = (name: string) => [...container.querySelectorAll("h3")].find((h) => h.textContent?.startsWith(name))!.closest<HTMLElement>(".flex-col")!;

    const more = () => [...column("Cold").querySelectorAll("button")].find((b) => b.textContent === "Show more");
    const cards = (name: string) => [...column(name).querySelectorAll(".glass")].map((el) => el.textContent!.match(/[a-z]+-\d+/)![0]);
    const moveTo = async (id: string, stage: string) => {
        const select = card(id).querySelector("select")!;
        await act(async () => {
            Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value")!.set!.call(select, stage);
            select.dispatchEvent(new Event("change", { bubbles: true }));
        });
        await settle();
    };

    it("shows every lead of a long column, also one that changed since the board was loaded", async () => {
        saved = Array.from({ length: 530 }, (_, i) => lead(`cold-${i}`, "COLD"));
        await render();
        saved = [saved[529]!, ...saved.slice(0, 529)]; // the last one is now the newest, so everyone else is one place further down
        while (more()) {
            const before = cards("Cold").length;
            await act(async () => more()!.click());
            await settle();
            expect(cards("Cold").length).toBeGreaterThan(before);
        }
        expect(cards("Cold")).toHaveLength(530);
        expect(new Set(cards("Cold")).size).toBe(530);
        expect(column("Cold").textContent).not.toContain("Latest");
    }, 20_000);

    it("shows a lead once, in its new column, when someone else moved it before more leads were loaded", async () => {
        saved = [...Array.from({ length: 130 }, (_, i) => lead(`cold-${i}`, "COLD")), lead("hot-1", "HOT")];
        await render();
        saved = saved.map((l) => (l.id === "hot-1" ? { ...l, pipelineState: "COLD" } : l));
        await act(async () => more()!.click());
        await settle();
        expect(cards("Cold")).toContain("hot-1");
        expect(cards("Cold")).toHaveLength(131);
        expect(cards("Hot")).toEqual([]);
        expect(column("Hot").textContent).toContain("🔥0");
    });

    it("drops an answer that arrives after a move has loaded the board again", async () => {
        saved = [...Array.from({ length: 130 }, (_, i) => lead(`cold-${i}`, "COLD")), lead("hot-lead", "HOT")];
        await render();
        let arrive = () => {};
        leadsWait = new Promise((resolve) => { arrive = resolve; });
        await act(async () => more()!.click());
        leadsWait = null;
        patch = () => { saved = saved.map((l) => (l.id === "cold-5" ? { ...l, pipelineState: "WARM" } : l)); return json(200, {}); };
        await moveTo("cold-5", "WARM");
        await act(async () => arrive());
        await settle();
        expect(cards("Warm")).toEqual(["cold-5"]);
        expect(cards("Cold")).not.toContain("cold-5");
        expect(cards("Cold")).toHaveLength(129);
    });

    it("shows a stage's leads however many newer leads other stages have, and loads the rest of a long column", async () => {
        saved = [...Array.from({ length: 130 }, (_, i) => lead(`cold-${i}`, "COLD")), lead("stalled-deal", "HOT")];
        await render();
        expect(column("Hot").textContent).toContain("stalled-deal");
        expect(column("Hot").textContent).not.toContain("Latest");
        expect(column("Cold").querySelectorAll(".glass")).toHaveLength(100);
        expect(column("Cold").textContent).toContain("Latest 100 of 130");
        await act(async () => more()!.click());
        await settle();
        expect(column("Cold").querySelectorAll(".glass")).toHaveLength(130);
        expect(column("Cold").textContent).toContain("cold-129");
        expect(column("Cold").textContent).not.toContain("Latest");
        expect(more()).toBeUndefined();
        expect(column("Hot").querySelectorAll(".glass")).toHaveLength(1);
    });

    it("points to Leads, not to Show more, when a column holds as many as it can", async () => {
        max = 150;
        saved = Array.from({ length: 200 }, (_, i) => lead(`cold-${i}`, "COLD"));
        await render();
        await act(async () => more()!.click());
        await settle();
        expect(column("Cold").textContent).toContain("Latest 150 of 200");
        expect(more()).toBeUndefined();
        expect([...column("Cold").querySelectorAll("a")].map((a) => a.getAttribute("href"))).toContain("/leads");
    });

    it("loads the board with one request, and the value of the pipeline with it", async () => {
        await render();
        expect(fetchMock.mock.calls.filter(([url]) => !url.includes("/pipeline/tasks"))).toHaveLength(1);
        expect(container.textContent).toContain("$5");
    });

    it.each([
        ["answers with an error", () => json(503, { error: "no" })],
        ["cannot be reached", () => { throw new Error("offline"); }],
    ])("says every column is missing when the board %s, and loads it on Try again", async (_, answer) => {
        boardAnswer = answer;
        await render();
        expect(column("Warm").textContent).toContain("Could not load these leads");
        expect(column("Hot").textContent).toContain("Could not load these leads");
        expect(toast.error).toHaveBeenCalledTimes(1);

        boardAnswer = null;
        await act(async () => [...column("Warm").querySelectorAll("button")].find((b) => b.textContent === "Try again")!.click());
        await settle();
        expect(card("warm-lead")).toBeDefined();
    });

    it("keeps the other columns when one cannot be read, and says that one is missing", async () => {
        failing = "WARM";
        await render();
        expect(card("hot-quiet")).toBeDefined();
        expect(card("hot-active")).toBeDefined();
        expect(column("Warm").textContent).toContain("Could not load these leads");
        expect(column("Hot").textContent).not.toContain("Could not load these leads");
        expect(toast.error).toHaveBeenCalledTimes(1);
        expect(toast.error).toHaveBeenCalledWith("Failed to load pipeline data");

        failing = null;
        await act(async () => [...column("Warm").querySelectorAll("button")].find((b) => b.textContent === "Try again")!.click());
        await settle();
        expect(card("warm-lead")).toBeDefined();
        expect(column("Warm").textContent).not.toContain("Could not load these leads");
    });

    it("marks only the Hot leads that went quiet", async () => {
        await render();
        expect(card("hot-quiet").textContent).toContain("Quiet 21 days");
        expect(card("hot-active").textContent).not.toContain("Quiet");
        expect(card("warm-lead").textContent).not.toContain("Quiet");
    });

    it("shows the board without the marks when they cannot be read", async () => {
        quiet = null;
        await render();
        expect(card("hot-quiet")).toBeDefined();
        expect(container.textContent).not.toContain("Quiet");
        expect(toast.error).not.toHaveBeenCalled();
    });

    it("colours the score bar by the lead's stage, not by the score", async () => {
        await render();
        expect(card("hot-quiet").querySelector('[style="width: 20%;"]')!.className).toContain("bg-destructive");
        expect(card("warm-lead").querySelector('[style="width: 90%;"]')!.className).toContain("bg-warning");
    });

    it("keeps the card in its column and shows the reason when a move is refused", async () => {
        await render();
        const select = card("hot-active").querySelector("select")!;
        await moveTo("hot-active", "COMPLETED");
        const [url, init] = fetchMock.mock.calls.find(([, i]) => i?.method === "PATCH")!;
        expect(url).toMatch(/\/pipeline\/leads\/hot-active$/);
        expect(JSON.parse(init.body)).toEqual({ status: "COMPLETED" });
        expect(toast.error).toHaveBeenCalledWith("This lead is already further along.");
        expect(toast.success).not.toHaveBeenCalled();
        const hot = [...container.querySelectorAll("h3")].find((h) => h.textContent?.startsWith("Hot"))!.closest(".flex-col")!;
        expect(hot.textContent).toContain("hot-active");
        expect(select.value).toBe("");
        expect(select.disabled).toBe(false);
    });
});
