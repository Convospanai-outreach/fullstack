import { readFileSync, readdirSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { mockPrisma, mockOpenAICreate, mockBatchCreate } = vi.hoisted(() => ({
    mockPrisma: {
        team: { findUnique: vi.fn() },
        agentMemory: { findMany: vi.fn() },
        lLMUsageLog: { create: vi.fn().mockResolvedValue({}) },
        manualReview: { create: vi.fn().mockResolvedValue({}) },
        organizationPolicy: { findUnique: vi.fn() },
    },
    mockOpenAICreate: vi.fn(),
    mockBatchCreate: vi.fn(),
}));

vi.mock("@/lib/db", () => ({ prisma: mockPrisma }));
vi.mock("@/lib/credits", () => ({ deductCredits: vi.fn().mockResolvedValue(true), refundCredits: vi.fn().mockResolvedValue(undefined) }));
vi.mock("@/lib/logger", () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));
vi.mock("@/modules/crystal-knows/service/crystalService", () => ({ CrystalService: { getGuidanceForLead: vi.fn().mockResolvedValue("") } }));
vi.mock("openai", () => ({
    default: class MockOpenAI {
        chat = { completions: { create: mockOpenAICreate } };
    },
}));
vi.mock("@anthropic-ai/sdk", () => ({
    default: class MockAnthropic {
        messages = { batches: { create: mockBatchCreate } };
    },
}));

import { CampaignAgent } from "../ai/agents/CampaignAgent";
import { InboxAgent } from "../ai/agents/InboxAgent";
import { aiService } from "../aiService";
import { deductCredits } from "../credits";

const TEAM = "3f1c2a4e-8b7d-4c1a-9e2f-1a2b3c4d5e6f";
const reply = (content: string) => mockOpenAICreate.mockResolvedValue({ choices: [{ message: { content } }], usage: { prompt_tokens: 10, completion_tokens: 5 } });
const system = () => (mockOpenAICreate.mock.calls.at(-1)![0].messages as { role: string; content: string }[]).find((m) => m.role === "system")?.content ?? "";

beforeEach(() => {
    vi.clearAllMocks();
    mockPrisma.team.findUnique.mockResolvedValue({
        aiConfig: { tone: "Dry and exact", signOff: "Cheers,", providers: { openai: { apiKey: "team-openai" }, anthropic: { apiKey: "team-anthropic" } } },
    });
    mockPrisma.organizationPolicy.findUnique.mockResolvedValue(null);
    mockPrisma.agentMemory.findMany.mockResolvedValue([{ key: "forbidden_words", value: "synergy" }]);
});

describe("team voice in AI calls", () => {
    it("goes with a call that asks for it, after the call's own system prompt", async () => {
        reply("A note.");
        await aiService.askAI("Write a note", TEAM, { taskType: "EMAIL_DRAFT", disableGuardrails: true, systemPrompt: "OWN RULES", teamVoice: "email" });
        expect(system()).toMatch(/^OWN RULES[\s\S]*Dry and exact[\s\S]*synergy[\s\S]*Cheers,/);
    });

    it("stays out of a call that writes nothing for a reader", async () => {
        reply("A summary.");
        await aiService.askAI("Summarise", TEAM, { disableGuardrails: true });
        expect(system()).toBe("");
    });

    it("uses the data's team when the call is not billed to one", async () => {
        vi.stubEnv("OPENAI_API_KEY", "platform-openai");
        reply("A note.");
        await aiService.askAI("Write a note", undefined, { disableGuardrails: true, dataTeamId: TEAM, teamVoice: "copy" });
        expect(system()).toContain("Dry and exact");
        vi.unstubAllEnvs();
    });

    it("reaches every message helper", async () => {
        const helpers: [string, string, () => Promise<unknown>][] = [
            ["email draft", '{"subject":"s","body":"b"}', () => aiService.generateEmailDraft({ fullName: "Ann" }, null, TEAM, "")],
            ["connection note", "Hi Ann", () => aiService.generateConnectionMessage("CTO", TEAM)],
            ["comment", "Nice", () => aiService.generateComment("post", "profile", TEAM)],
            ["improved email", "Better", () => aiService.improveEmail("text", TEAM)],
            ["smart reply", '["a","b","c"]', () => aiService.generateSmartReply("Lead: hi", "", [], TEAM)],
        ];
        for (const [name, answer, call] of helpers) {
            reply(answer);
            await call();
            expect(system(), name).toContain("Dry and exact");
        }
    });

    it("reaches the agents that write a sequence or suggest replies", async () => {
        reply("[]");
        await new CampaignAgent(TEAM).generateSequence({ goal: "meetings", audience: "CTOs", tone: "" });
        expect(system()).toContain("Dry and exact");
        mockOpenAICreate.mockClear();
        reply("{}");
        await new InboxAgent(TEAM).analyzeThread({ messages: [{ role: "Lead", content: "hi" }] });
        expect(system()).toContain("Dry and exact");
    });

    it("reaches batch drafts", async () => {
        mockBatchCreate.mockResolvedValue({ id: "batch-1" });
        await aiService.submitMessageBatch([{ customId: "c1", prompt: "Draft it" }], TEAM, { taskType: "EMAIL_DRAFT_BATCH", teamVoice: "email" });
        expect(mockBatchCreate.mock.calls[0]![0].requests[0].params.system).toContain("Dry and exact");
    });

    it("counts towards the credits reserved for a call and for each batch request", async () => {
        const long = "Plain words. ".repeat(46);
        mockPrisma.team.findUnique.mockResolvedValue({
            aiConfig: { tone: long, audience: long, structure: long, ctaStyle: long, greeting: long, signOff: long, providers: { openai: { apiKey: "team-openai" }, anthropic: { apiKey: "team-anthropic" } } },
        });
        const reserved = () => vi.mocked(deductCredits).mock.calls[0]![1];

        reply("A note.");
        await aiService.askAI("Write a note", TEAM, { disableGuardrails: true });
        const without = reserved();
        vi.mocked(deductCredits).mockClear();
        await aiService.askAI("Write a note", TEAM, { disableGuardrails: true, teamVoice: "email" });
        expect(reserved()).toBeGreaterThan(without);

        vi.mocked(deductCredits).mockClear();
        mockBatchCreate.mockResolvedValue({ id: "batch-1" });
        const requests = [{ customId: "c1", prompt: "Draft it" }, { customId: "c2", prompt: "Draft it" }];
        await aiService.submitMessageBatch(requests, TEAM, { taskType: "EMAIL_DRAFT_BATCH", teamVoice: "email" });
        expect(reserved()).toBe(4);
    });
});

// A new writer that forgets the team's voice sounds like us, not like the customer. Each file that calls askAI either
// sends `teamVoice` with every call, or is listed here with the reason it writes nothing a reader sees.
const NOT_COPY: Record<string, string> = {
    "routes/ai/execute/route.ts": "a generic prompt from our own web app, which sets its own options",
    "src/ai/gemini.ts": "a wrapper nothing imports",
    "src/lib/ai/BaseAgent.ts": "each agent says whether it writes copy; the ones that do are tested above",
    "src/lib/ai/flows/calendar_nurture_flow.ts": "picks a next action",
    "src/lib/ai/groundingEvaluator.ts": "scores an answer",
    "src/lib/governance/complianceEvaluator.ts": "scores a text",
    "src/modules/inbox/replyNote.ts": "an internal note for the team",
    "src/modules/onboarding/service/websiteScan.ts": "reads the team's website",
    "src/modules/optimization/ContextBundler.ts": "summarises context for another prompt",
    "src/modules/rag/service/BullsEyeRAG.ts": "retrieval",
    "src/modules/ml-training/generators/SyntheticGenerator.ts": "training data",
    "src/services/basicAnswerService.ts": "in-app help for our own users",
    "src/workers/handlers/agent-worker.ts": "internal workspace reviews",
    "src/workers/handlers/user-behavior-swarm.ts": "internal workspace reviews",
};

describe("every AI writer sends the team's voice", () => {
    const root = join(__dirname, "../../..");
    const files = ["src", "routes"].flatMap((dir) =>
        readdirSync(join(root, dir), { recursive: true, encoding: "utf8" }).map((file) => join(root, dir, file)))
        .filter((file) => file.endsWith(".ts") && !/\.test\.ts$|[\\/](?:__tests__|scripts)[\\/]/.test(file) && !file.endsWith(join("lib", "aiService.ts")));

    it("or is listed as not writing copy", () => {
        const missing: string[] = [];
        for (const file of files) {
            const source = readFileSync(file, "utf8");
            const calls = (source.match(/\baskAI\(/g) ?? []).length;
            const name = relative(root, file).split(sep).join("/");
            // The wizard's calls share one options object.
            if (!calls || NOT_COPY[name] || /\bAI_OPTIONS = \{[^}]*teamVoice/.test(source)) continue;
            if ((source.match(/\bteamVoice: |\{ teamVoice: /g) ?? []).length < calls) missing.push(name);
        }
        expect(missing).toEqual([]);
    });
});
