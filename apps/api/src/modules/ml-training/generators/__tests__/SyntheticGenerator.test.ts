import { describe, it, expect, vi, beforeEach } from "vitest";

const { mockAsk } = vi.hoisted(() => ({ mockAsk: vi.fn() }));
vi.mock("@/lib/aiService", () => ({ aiService: { askAI: mockAsk } }));
vi.mock("@/lib/db", () => ({ prisma: {} }));

import { SyntheticDataGenerator } from "../SyntheticGenerator";
import { PROMPT_TEMPLATES, type TrainingTaskType } from "../PromptTemplates";

const taskType = Object.keys(PROMPT_TEMPLATES)[0] as TrainingTaskType;
const rec = (n: number) => ({ task_type: taskType, input_text: `in ${n}`, brand_rules: {}, policy_rules: {}, expected_output: `out ${n}`, rejection_conditions: [] });

describe("SyntheticDataGenerator.generateTaskData parsing", () => {
    beforeEach(() => vi.clearAllMocks());

    it("parses a bare JSON array with several records", async () => {
        mockAsk.mockResolvedValue(JSON.stringify([rec(1), rec(2)]));
        expect(await new SyntheticDataGenerator().generateTaskData(taskType, 2, "t")).toHaveLength(2);
    });
    it("parses a fenced array", async () => {
        mockAsk.mockResolvedValue("```json\n" + JSON.stringify([rec(1), rec(2)]) + "\n```");
        expect(await new SyntheticDataGenerator().generateTaskData(taskType, 2, "t")).toHaveLength(2);
    });
    it("parses an array wrapped in prose", async () => {
        mockAsk.mockResolvedValue("Here you go: " + JSON.stringify([rec(1), rec(2)]));
        expect(await new SyntheticDataGenerator().generateTaskData(taskType, 2, "t")).toHaveLength(2);
    });
    it("rejects a non-array reply", async () => {
        mockAsk.mockResolvedValue(JSON.stringify(rec(1)));
        await expect(new SyntheticDataGenerator().generateTaskData(taskType, 1, "t")).rejects.toThrow("Failed to parse");
    });
});
