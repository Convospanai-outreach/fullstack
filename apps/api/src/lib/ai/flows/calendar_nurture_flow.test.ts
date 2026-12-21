import { beforeEach, describe, expect, it, vi } from "vitest";

const askAI = vi.hoisted(() => vi.fn());
vi.mock("@/lib/aiService", () => ({ aiService: { askAI } }));
vi.mock("@/lib/logger", () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));

import { calendarNurtureFlow } from "./calendar_nurture_flow";

const input = { leadContext: "Ann at Acme", eventDetails: "Webinar", pastInteractions: "none", teamId: "t1" };

beforeEach(() => {
    askAI.mockReset();
    vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("calendarNurtureFlow", () => {
    it("passes a valid decision through", async () => {
        askAI.mockResolvedValue(JSON.stringify({ message: "Send the deck", nextAction: "SEND_MATERIAL" }));
        expect(await calendarNurtureFlow.run(input)).toEqual({ success: true, message: "Send the deck", nextAction: "SEND_MATERIAL" });
    });

    it.each([
        ["an action the flow does not define", { message: "x", nextAction: "WIRE_MONEY" }],
        ["no action at all", { message: "x" }],
        ["a non-string action", { message: "x", nextAction: { a: 1 } }],
    ])("does not turn %s into a follow-up task", async (_name, reply) => {
        askAI.mockResolvedValue(JSON.stringify(reply));
        expect((await calendarNurtureFlow.run(input)).success).toBe(false);
    });
});
