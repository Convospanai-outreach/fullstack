import { beforeEach, describe, expect, it, vi } from "vitest";

const askAI = vi.hoisted(() => vi.fn());
vi.mock("@/lib/aiService", () => ({ aiService: { askAI } }));
vi.mock("@/lib/mcp/McpManager", () => ({ mcpManager: {} }));
vi.mock("@/lib/ai/SovereignFirewall", () => ({ SovereignFirewall: {} }));
vi.mock("@/lib/ai/TOON", () => ({ TOON: {} }));

import { BullsEyeRAG } from "./BullsEyeRAG";

beforeEach(() => vi.resetAllMocks());

describe("BullsEyeRAG.detectSignal", () => {
    it("accepts a known type above the confidence bar", async () => {
        askAI.mockResolvedValue('{"type":"INTENT_DETECTED","confidence":0.9}');
        expect((await BullsEyeRAG.detectSignal("c1", "x"))?.type).toBe("INTENT_DETECTED");
    });
    it("rejects an unknown type, a non-numeric confidence and non-JSON text", async () => {
        vi.spyOn(console, "warn").mockImplementation(() => {});
        askAI.mockResolvedValueOnce('{"type":"MADE_UP","confidence":0.9}');
        expect(await BullsEyeRAG.detectSignal("c1", "x")).toBeNull();
        askAI.mockResolvedValueOnce('{"type":"INTENT_DETECTED","confidence":"0.9"}');
        expect(await BullsEyeRAG.detectSignal("c1", "x")).toBeNull();
        askAI.mockResolvedValueOnce("looks like INTENT_DETECTED to me");
        expect(await BullsEyeRAG.detectSignal("c1", "x")).toBeNull();
    });
});
