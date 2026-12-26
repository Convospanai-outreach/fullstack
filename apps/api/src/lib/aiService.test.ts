import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { mockPrisma, mockDeductCredits, mockRefundCredits, mockOpenAICreate, mockAnthropicCreate, mockOpenAIEmbeddingsCreate, mockGetCampaignContext, mockGeneratePersonalityPrompt, llmCtorOptions } = vi.hoisted(() => ({
    llmCtorOptions: { openai: undefined as any, anthropic: undefined as any },
    mockPrisma: {
        team: { findUnique: vi.fn() },
        agentMemory: { findMany: async () => [] },
        organizationPolicy: { findUnique: vi.fn() },
        lLMUsageLog: { create: vi.fn().mockResolvedValue({}) },
    },
    mockDeductCredits: vi.fn().mockResolvedValue(true),
    mockRefundCredits: vi.fn().mockResolvedValue(undefined),
    mockOpenAICreate: vi.fn(),
    mockAnthropicCreate: vi.fn(),
    mockOpenAIEmbeddingsCreate: vi.fn(),
    mockGetCampaignContext: vi.fn().mockResolvedValue(""),
    mockGeneratePersonalityPrompt: vi.fn().mockResolvedValue(null),
}));

const { mockOpenAIImagesGenerate } = vi.hoisted(() => ({ mockOpenAIImagesGenerate: vi.fn() }));
vi.mock("@/lib/db", () => ({ prisma: mockPrisma }));
vi.mock("@/lib/credits", () => ({
    deductCredits: mockDeductCredits,
    refundCredits: mockRefundCredits,
}));
vi.mock("@/lib/logger", () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));
vi.mock("@/modules/knowledge/services/knowledgeOrchestrator", () => ({
    KnowledgeOrchestrator: vi.fn(function KnowledgeOrchestrator() {
        return { getCampaignContext: mockGetCampaignContext };
    }),
}));
vi.mock("@/modules/crystal-knows/service/crystalService", () => ({
    CrystalService: { getGuidanceForLead: mockGeneratePersonalityPrompt },
}));
vi.mock("openai", () => ({
    default: class MockOpenAI {
        chat = { completions: { create: mockOpenAICreate } };
        embeddings = { create: mockOpenAIEmbeddingsCreate };
        images = { generate: mockOpenAIImagesGenerate };
        constructor(options: any) { llmCtorOptions.openai = options; }
    },
}));
vi.mock("@anthropic-ai/sdk", () => ({
    default: class MockAnthropic {
        messages = { create: mockAnthropicCreate };
        constructor(options: any) { llmCtorOptions.anthropic = options; }
    },
}));

import { aiService, currentAnthropicModel, loadTeamProviders } from "./aiService";
import { TaskComplexity } from "@/ai/types";

// process.env is unset for GEMINI/ANTHROPIC, so loadTeamProviders resolves
// only the team's configured OpenAI key - no per-provider branching needed.
describe("AIService.generateEmailDraft - TOON serialization (AI cost optimization)", () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mockPrisma.team.findUnique.mockResolvedValue({
            aiConfig: { providers: { openai: { apiKey: "test-key", model: "gpt-4o-mini" } } },
        });
    });

    it("serializes lead/ICP data via TOON's compact tabular format, not verbose JSON.stringify", async () => {
        mockOpenAICreate.mockResolvedValue({
            choices: [{ message: { content: JSON.stringify({ subject: "Hi", body: "Hello there" }) } }],
            usage: { prompt_tokens: 50, completion_tokens: 20 },
        });

        const lead = { fullName: "Jane Doe", company: "Acme Corp", jobTitle: "VP Sales" };
        const icp = { industries: ["SaaS"], companySize: { min: 50, max: 500 } };

        await aiService.generateEmailDraft(lead, icp, "team-1");

        expect(mockOpenAICreate).toHaveBeenCalled();
        const sentPrompt = mockOpenAICreate.mock.calls[0][0].messages[0].content as string;

        // TOON's object serialization drops JSON's quoted keys and
        // colon-space formatting entirely (e.g. `fullName:Jane Doe` instead
        // of `"fullName": "Jane Doe"`), so the sent prompt must never contain
        // JSON.stringify's characteristic quoted-key shape.
        expect(sentPrompt).toContain("fullName:Jane Doe");
        expect(sentPrompt).not.toContain('"fullName":');
        expect(sentPrompt).not.toContain('"fullName": "Jane Doe"');
    });

    it("grounds the prompt with knowledge base context when the lead has an id", async () => {
        mockGetCampaignContext.mockResolvedValueOnce("- Acme Corp (2026-09-01): expressed pricing interest.");
        mockOpenAICreate.mockResolvedValue({
            choices: [{ message: { content: JSON.stringify({ subject: "Hi", body: "Hello there" }) } }],
            usage: { prompt_tokens: 50, completion_tokens: 20 },
        });

        const lead = { id: "lead-1", campaignId: "campaign-1", fullName: "Jane Doe", company: "Acme Corp" };
        await aiService.generateEmailDraft(lead, null, "team-1");

        expect(mockGetCampaignContext).toHaveBeenCalledWith("campaign-1", "lead-1");
        const sentPrompt = mockOpenAICreate.mock.calls[0][0].messages[0].content as string;
        expect(sentPrompt).toContain("expressed pricing interest");
    });

    it("falls back to 'None' when there is no knowledge base context", async () => {
        mockGetCampaignContext.mockResolvedValueOnce("");
        mockOpenAICreate.mockResolvedValue({
            choices: [{ message: { content: JSON.stringify({ subject: "Hi", body: "Hello there" }) } }],
            usage: { prompt_tokens: 50, completion_tokens: 20 },
        });

        await aiService.generateEmailDraft({ fullName: "Jane Doe" }, null, "team-1");

        const sentPrompt = mockOpenAICreate.mock.calls[0][0].messages[0].content as string;
        expect(sentPrompt).toContain("Relevant knowledge base context:\nNone");
    });

    it("grounds the prompt with Crystal Knows personality guidance when the lead has a profile id", async () => {
        mockGeneratePersonalityPrompt.mockResolvedValueOnce("Be direct and results-focused; skip small talk.");
        mockOpenAICreate.mockResolvedValue({
            choices: [{ message: { content: JSON.stringify({ subject: "Hi", body: "Hello there" }) } }],
            usage: { prompt_tokens: 50, completion_tokens: 20 },
        });

        const lead = { fullName: "Jane Doe", enrichedData: { crystalKnows: { profileId: "profile-1" } } };
        await aiService.generateEmailDraft(lead, null, "team-1");

        expect(mockGeneratePersonalityPrompt).toHaveBeenCalledWith("team-1", lead, "write a cold outreach email");
        const sentPrompt = mockOpenAICreate.mock.calls[0][0].messages[0].content as string;
        expect(sentPrompt).toContain("Be direct and results-focused");
    });

    it("falls back to 'None' for personality guidance when the lead has no Crystal profile", async () => {
        mockGeneratePersonalityPrompt.mockResolvedValueOnce("");
        mockOpenAICreate.mockResolvedValue({
            choices: [{ message: { content: JSON.stringify({ subject: "Hi", body: "Hello there" }) } }],
            usage: { prompt_tokens: 50, completion_tokens: 20 },
        });

        await aiService.generateEmailDraft({ fullName: "Jane Doe" }, null, "team-1");

        const sentPrompt = mockOpenAICreate.mock.calls[0][0].messages[0].content as string;
        expect(sentPrompt).toContain("Personality guidance (DISC):\nNone");
    });
});

describe("AIService.askAI - TRIVIAL complexity tier (AI cost optimization)", () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mockPrisma.team.findUnique.mockResolvedValue({
            aiConfig: { providers: { anthropic: { apiKey: "test-key" } } },
        });
        mockAnthropicCreate.mockResolvedValue({
            content: [{ type: "text", text: "42" }],
            usage: { input_tokens: 20, output_tokens: 2 },
        });
    });

    it("routes a TRIVIAL-complexity call to the cheap Haiku model, not the default Sonnet strategic model", async () => {
        await aiService.askAI("Score this text 0-100", "team-1", {
            taskType: "ANALYSIS",
            complexity: TaskComplexity.TRIVIAL,
        });

        expect(mockAnthropicCreate).toHaveBeenCalled();
        expect(mockAnthropicCreate.mock.calls[0][0].model).toBe("claude-haiku-5-5");
    });

    it("defaults to the strategic Sonnet model when no complexity is given", async () => {
        await aiService.askAI("Write a creative pitch", "team-1", { taskType: "GENERATION" });

        expect(mockAnthropicCreate).toHaveBeenCalled();
        expect(mockAnthropicCreate.mock.calls[0][0].model).toBe("claude-sonnet-5-5");
    });
});

describe("AIService.askAI - DeepSeek model for every tier", () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mockPrisma.team.findUnique.mockResolvedValue({
            aiConfig: { providers: { deepseek: { apiKey: "test-key" } } },
        });
        mockOpenAICreate.mockResolvedValue({
            choices: [{ message: { content: "ok" } }],
            usage: { prompt_tokens: 10, completion_tokens: 2 },
        });
    });

    it("uses deepseek-chat (Flash, no thinking) even for the default strategic tier, never deepseek-reasoner", async () => {
        for (const complexity of [undefined, TaskComplexity.STRATEGIC, TaskComplexity.ROUTINE, TaskComplexity.TRIVIAL]) {
            await aiService.askAI("Write a short pitch", "team-1", { taskType: "GENERATION", ...(complexity ? { complexity } : {}) });
        }
        expect(mockOpenAICreate).toHaveBeenCalledTimes(4);
        for (const call of mockOpenAICreate.mock.calls) expect(call[0].model).toBe("deepseek-chat");
    });
});

describe("AIService.getRagEmbedding (RAG vector search)", () => {
    beforeEach(() => {
        vi.clearAllMocks();
    });

    it("throws a clear, catchable error when no OpenAI key is configured for the team", async () => {
        mockPrisma.team.findUnique.mockResolvedValue({
            aiConfig: { providers: { anthropic: { apiKey: "test-key" } } },
        });

        await expect(aiService.getRagEmbedding("some text", "team-1")).rejects.toThrow(
            "RAG embeddings require a configured OpenAI API key"
        );
        expect(mockOpenAIEmbeddingsCreate).not.toHaveBeenCalled();
    });

    it("always uses text-embedding-3-small, never the team's configured chat model", async () => {
        mockPrisma.team.findUnique.mockResolvedValue({
            aiConfig: { providers: { openai: { apiKey: "test-key", model: "gpt-4o" } } },
        });
        mockOpenAIEmbeddingsCreate.mockResolvedValue({
            data: [{ embedding: [0.1, 0.2, 0.3] }],
            usage: { prompt_tokens: 5 },
        });

        const embedding = await aiService.getRagEmbedding("some text", "team-1");

        expect(mockOpenAIEmbeddingsCreate).toHaveBeenCalledWith(
            expect.objectContaining({ model: "text-embedding-3-small" })
        );
        expect(embedding).toEqual([0.1, 0.2, 0.3]);
    });
});

// Regression for roadmap B-06: LLM SDK clients default to a ~10-minute timeout
// with automatic retries, so a stuck provider call hangs the request handler.
// Assert each client is constructed with an explicit timeout and retry cap.
describe("AIService - LLM client timeouts (B-06)", () => {
    beforeEach(() => {
        vi.clearAllMocks();
        llmCtorOptions.openai = undefined;
        llmCtorOptions.anthropic = undefined;
    });

    it("constructs the OpenAI client with a 30s timeout and 1 retry", async () => {
        mockPrisma.team.findUnique.mockResolvedValue({
            aiConfig: { providers: { openai: { apiKey: "test-key", model: "gpt-4o-mini" } } },
        });
        mockOpenAICreate.mockResolvedValue({
            choices: [{ message: { content: JSON.stringify({ subject: "Hi", body: "Hello" }) } }],
            usage: { prompt_tokens: 10, completion_tokens: 5 },
        });

        await aiService.generateEmailDraft({ fullName: "Jane" }, null, "team-1");

        expect(llmCtorOptions.openai).toMatchObject({ timeout: 30_000, maxRetries: 1 });
    });

    it("constructs the Anthropic client with a 30s timeout and 1 retry", async () => {
        mockPrisma.team.findUnique.mockResolvedValue({
            aiConfig: { providers: { anthropic: { apiKey: "test-key", model: "claude-3-5-sonnet" } } },
        });
        mockAnthropicCreate.mockResolvedValue({
            content: [{ type: "text", text: JSON.stringify({ subject: "Hi", body: "Hello" }) }],
            usage: { input_tokens: 10, output_tokens: 5 },
        });

        await aiService.generateEmailDraft({ fullName: "Jane" }, null, "team-1");

        expect(llmCtorOptions.anthropic).toMatchObject({ timeout: 30_000, maxRetries: 1 });
    });
});

// A settlement error after a successful provider call used to land in the provider catch:
// the result was discarded, the next provider was called and the reservation refunded.
describe("AIService - credit settlement failure after a successful generation", () => {
    const BILLED_TEAM = "11111111-1111-4111-8111-111111111111";

    beforeEach(() => {
        vi.clearAllMocks();
        mockPrisma.team.findUnique.mockResolvedValue({
            aiConfig: { providers: { openai: { apiKey: "test-key", model: "gpt-4o-mini" } } },
        });
        // Reservation succeeds; the usage-adjustment debit hits a DB error.
        mockDeductCredits.mockResolvedValueOnce(true).mockRejectedValueOnce(new Error("connection reset"));
    });

    it("returns the generated text, calls the provider once and keeps the reservation", async () => {
        mockOpenAICreate.mockResolvedValue({
            choices: [{ message: { content: "Drafted reply" } }],
            usage: { prompt_tokens: 6000, completion_tokens: 500 },
        });

        const text = await aiService.askAI("Draft a reply", BILLED_TEAM, { taskType: "GENERATION" });

        expect(text).toBe("Drafted reply");
        expect(mockOpenAICreate).toHaveBeenCalledTimes(1);
        expect(mockDeductCredits).toHaveBeenCalledTimes(2);
        expect(mockRefundCredits).not.toHaveBeenCalled();
    });

    it("returns the embedding instead of throwing and refunding", async () => {
        mockOpenAIEmbeddingsCreate.mockResolvedValue({
            data: [{ embedding: [0.1, 0.2] }],
            usage: { prompt_tokens: 6000 },
        });

        await expect(aiService.getRagEmbedding("some text", BILLED_TEAM)).resolves.toEqual([0.1, 0.2]);
        expect(mockRefundCredits).not.toHaveBeenCalled();
    });
});

describe("retired Anthropic model IDs are mapped at load time", () => {
    beforeEach(() => {
        vi.clearAllMocks();
        delete process.env["ANTHROPIC_API_KEY"];
        delete process.env["ANTHROPIC_MODEL"];
    });

    it.each([
        ["claude-3-5-sonnet", "claude-sonnet-5-5"],
        ["claude-3-5-sonnet-20241022", "claude-sonnet-5-5"],
        ["claude-3-7-sonnet-20250219", "claude-sonnet-5-5"],
        ["claude-3-sonnet-20240229", "claude-sonnet-5-5"],
        ["claude-sonnet-4-20250514", "claude-sonnet-5-5"],
        ["claude-3-5-haiku", "claude-haiku-5-5"],
        ["claude-3-haiku-20240307", "claude-haiku-5-5"],
        ["claude-3-opus", "claude-opus-5-5"],
        ["claude-opus-4-1-20250805", "claude-opus-5-5"],
        ["claude-2.1", "claude-sonnet-5-5"],
    ])("%s -> %s", (saved, expected) => {
        expect(currentAnthropicModel(saved)).toBe(expected);
    });

    it.each(["claude-sonnet-5-5", "claude-sonnet-4-5", "claude-sonnet-4-6", "claude-opus-5-5", "claude-haiku-5-5", "claude-opus-4-8"])(
        "leaves the current model %s alone",
        (model) => {
            expect(currentAnthropicModel(model)).toBe(model);
        },
    );

    it("leaves an unset model unset so the tier default applies", () => {
        expect(currentAnthropicModel(undefined)).toBeUndefined();
    });

    it("maps a retired model saved in a team's AI config", async () => {
        mockPrisma.team.findUnique.mockResolvedValue({
            aiConfig: { providers: { anthropic: { apiKey: "k", model: "claude-3-5-sonnet-20241022" } } },
        });

        const providers = await loadTeamProviders("team-1");

        expect(providers.anthropic).toEqual({ apiKey: "k", model: "claude-sonnet-5-5" });
    });

    it("maps a retired model that comes from ANTHROPIC_MODEL", async () => {
        process.env["ANTHROPIC_API_KEY"] = "env-key";
        process.env["ANTHROPIC_MODEL"] = "claude-3-5-haiku";
        mockPrisma.team.findUnique.mockResolvedValue({ aiConfig: null });

        try {
            expect((await loadTeamProviders("team-1")).anthropic?.model).toBe("claude-haiku-5-5");
            expect((await loadTeamProviders()).anthropic?.model).toBe("claude-haiku-5-5");
        } finally {
            delete process.env["ANTHROPIC_API_KEY"];
            delete process.env["ANTHROPIC_MODEL"];
        }
    });
});

describe("AIService.askAI - Anthropic drafts that are cut off or empty", () => {
    const longDraft = { subject: "Hi", body: "Hello there, I noticed your team is hiring" };

    beforeEach(() => {
        vi.clearAllMocks();
        mockPrisma.team.findUnique.mockResolvedValue({
            aiConfig: { providers: { anthropic: { apiKey: "test-key" } } },
        });
    });

    it("leaves room for adaptive thinking: the cap is well above the old 800 tokens", async () => {
        mockAnthropicCreate.mockResolvedValue({
            content: [{ type: "text", text: JSON.stringify(longDraft) }],
            stop_reason: "end_turn",
            usage: { input_tokens: 20, output_tokens: 60 },
        });

        await aiService.askAI("Write a cold email", "team-1", { taskType: "GENERATION" });

        expect(mockAnthropicCreate.mock.calls[0][0].max_tokens).toBeGreaterThanOrEqual(4096);
    });

    it("reads the text block even when a thinking block comes first", async () => {
        mockAnthropicCreate.mockResolvedValue({
            content: [{ type: "thinking", thinking: "" }, { type: "text", text: JSON.stringify(longDraft) }],
            stop_reason: "end_turn",
            usage: { input_tokens: 20, output_tokens: 60 },
        });

        const out = await aiService.askAI("Write a cold email", "team-1", { taskType: "GENERATION", expectsJson: true });

        expect(JSON.parse(out as string)).toEqual(longDraft);
    });

    it("never returns a draft that stopped at max_tokens", async () => {
        mockAnthropicCreate.mockResolvedValue({
            content: [{ type: "text", text: '{"subject":"Hi","body":"Hello there, I noti' }],
            stop_reason: "max_tokens",
            usage: { input_tokens: 20, output_tokens: 4096 },
        });

        await expect(aiService.askAI("Write a cold email", "team-1", { taskType: "GENERATION" })).rejects.toThrow(/cut off/);
    });

    it("never returns an empty draft (thinking used the whole budget, or a refusal)", async () => {
        mockAnthropicCreate.mockResolvedValue({
            content: [{ type: "thinking", thinking: "" }],
            stop_reason: "end_turn",
            usage: { input_tokens: 20, output_tokens: 200 },
        });

        await expect(aiService.askAI("Write a cold email", "team-1", { taskType: "GENERATION" })).rejects.toThrow(/no text/);
    });
});

describe("AIService - chargeCredits flag", () => {
    const BILLED_TEAM = "11111111-1111-4111-8111-111111111111";
    const reply = { choices: [{ message: { content: "ok" } }], usage: { prompt_tokens: 100, completion_tokens: 10 } };

    beforeEach(() => {
        vi.clearAllMocks();
        mockPrisma.team.findUnique.mockResolvedValue({
            aiConfig: { providers: { openai: { apiKey: "test-key", model: "gpt-4o-mini" } } },
        });
        mockDeductCredits.mockResolvedValue(true);
        mockOpenAICreate.mockResolvedValue(reply);
    });

    it("takes no credits when chargeCredits is false, and still uses the team's key", async () => {
        await aiService.askAI("Summarize", BILLED_TEAM, { taskType: "GENERATION", chargeCredits: false });
        expect(mockOpenAICreate).toHaveBeenCalledTimes(1);
        expect(mockDeductCredits).not.toHaveBeenCalled();
    });

    it("still charges by default", async () => {
        await aiService.askAI("Summarize", BILLED_TEAM, { taskType: "GENERATION" });
        expect(mockDeductCredits).toHaveBeenCalled();
    });
});

describe("AIService - personal data is masked before a cloud model call (DPDP)", () => {
    const EMAIL = "asha.rao@acme.example";
    const original = process.env["LLM_PII_MASKING"];

    beforeEach(() => {
        vi.clearAllMocks();
        process.env["LLM_PII_MASKING"] = "on";
        mockPrisma.team.findUnique.mockResolvedValue({
            aiConfig: { providers: { openai: { apiKey: "test-key", model: "gpt-4o-mini" } } },
        });
        // The "model" repeats back whatever it was shown, so a masked prompt comes back as placeholders.
        mockOpenAICreate.mockImplementation(async ({ messages }: any) => ({
            choices: [{ message: { content: `Draft for ${messages[messages.length - 1].content}` } }],
            usage: { prompt_tokens: 10, completion_tokens: 5 },
        }));
    });

    afterEach(() => {
        if (original === undefined) delete process.env["LLM_PII_MASKING"]; else process.env["LLM_PII_MASKING"] = original;
    });

    const PROMPT = `Write to Asha Rao <${EMAIL}>, phone +91 98765 43210, PAN ABCDE1234F, Aadhaar 2345 6789 0123.`;

    it("sends no email, phone, PAN, Aadhaar or name to the model, and returns a draft with them restored", async () => {
        const out = await aiService.askAI(PROMPT, "team-1", { taskType: "GENERATION", disableGuardrails: true, piiNames: ["Asha Rao"] });

        const sent = JSON.stringify(mockOpenAICreate.mock.calls[0][0].messages);
        for (const secret of [EMAIL, "98765", "ABCDE1234F", "2345 6789 0123", "Asha", "Rao"]) expect(sent).not.toContain(secret);
        expect(out).toContain(EMAIL);
        expect(out).toContain("+91 98765 43210");
        expect(out).toContain("Asha Rao");
    });

    it("masks the system prompt too", async () => {
        await aiService.askAI("hi", "team-1", { taskType: "GENERATION", systemPrompt: `Never email ${EMAIL}`, disableGuardrails: true });

        const messages = mockOpenAICreate.mock.calls[0][0].messages;
        expect(messages[0].role).toBe("system");
        expect(JSON.stringify(messages)).not.toContain(EMAIL);
    });

    it("fails closed: when masking throws, the model is not called, no credits are taken, and the error says so", async () => {
        const piiMask = await import("@/lib/ai/piiMask");
        const spy = vi.spyOn(piiMask, "maskForLLM").mockImplementationOnce(() => { throw new piiMask.PiiMaskingError(); });

        await expect(aiService.askAI(PROMPT, "team-1", { taskType: "GENERATION" })).rejects.toThrow(/not sent/i);

        expect(mockOpenAICreate).not.toHaveBeenCalled();
        expect(mockDeductCredits).not.toHaveBeenCalled();
        spy.mockRestore();
    });

    it("sends the prompt unchanged when masking is not switched on", async () => {
        delete process.env["LLM_PII_MASKING"];

        await aiService.askAI(PROMPT, "team-1", { taskType: "GENERATION", disableGuardrails: true });

        expect(JSON.stringify(mockOpenAICreate.mock.calls[0][0].messages)).toContain(EMAIL);
    });

    it("masks the lead in an email draft, found by its fullName, and the draft comes back readable", async () => {
        mockOpenAICreate.mockImplementation(async ({ messages }: any) => ({
            choices: [{ message: { content: JSON.stringify({ subject: "Hi", body: messages[messages.length - 1].content.match(/<NAME_\d+_[0-9a-f]+>/)?.[0] ?? "NO NAME TOKEN" }) } }],
            usage: { prompt_tokens: 10, completion_tokens: 5 },
        }));

        const draft = await aiService.generateEmailDraft({ id: "l1", fullName: "Asha Rao", email: EMAIL, company: "Acme" }, null, "team-1");

        expect(JSON.stringify(mockOpenAICreate.mock.calls[0][0].messages)).not.toMatch(/Asha|asha\.rao/);
        expect(draft.body).toMatch(/Asha/);
    });
});

describe("AIService - embeddings and images are masked too (DPDP)", () => {
    const original = process.env["LLM_PII_MASKING"];
    beforeEach(() => {
        vi.clearAllMocks();
        process.env["LLM_PII_MASKING"] = "on";
        mockPrisma.team.findUnique.mockResolvedValue({ aiConfig: { providers: { openai: { apiKey: "test-key", model: "gpt-4o-mini" } } } });
        mockOpenAIEmbeddingsCreate.mockResolvedValue({ data: [{ embedding: [0.1] }], usage: { prompt_tokens: 5 } });
        mockOpenAIImagesGenerate.mockResolvedValue({ data: [{ b64_json: Buffer.from("img").toString("base64") }] });
    });
    afterEach(() => {
        if (original === undefined) delete process.env["LLM_PII_MASKING"]; else process.env["LLM_PII_MASKING"] = original;
    });

    it("sends no email, phone, PAN or Aadhaar to the embeddings model", async () => {
        await aiService.getEmbeddings("Asha asha.rao@acme.example +91 98765 43210 ABCDE1234F 2345 6789 0123", "team-1");

        const sent = JSON.stringify(mockOpenAIEmbeddingsCreate.mock.calls[0][0].input);
        for (const secret of ["asha.rao@acme.example", "98765", "ABCDE1234F", "2345 6789 0123"]) expect(sent).not.toContain(secret);
    });

    it("sends no personal data to the image model", async () => {
        await aiService.generateImage("A poster for asha.rao@acme.example, call +91 98765 43210", "team-1");

        const sent = String(mockOpenAIImagesGenerate.mock.calls[0][0].prompt);
        expect(sent).not.toContain("asha.rao@acme.example");
        expect(sent).not.toContain("98765");
    });
});

describe("AIService - a reply that cannot be restored is final (DPDP)", () => {
    const original = process.env["LLM_PII_MASKING"];
    afterEach(() => {
        if (original === undefined) delete process.env["LLM_PII_MASKING"]; else process.env["LLM_PII_MASKING"] = original;
    });

    it("does not try another provider or retry, and rethrows the masking error", async () => {
        process.env["LLM_PII_MASKING"] = "on";
        vi.clearAllMocks();
        mockPrisma.team.findUnique.mockResolvedValue({ aiConfig: { providers: { openai: { apiKey: "k", model: "gpt-4o-mini" }, anthropic: { apiKey: "k", model: "claude-x" } } } });
        mockOpenAICreate.mockImplementation(async (req: any) => {
            const token = JSON.stringify(req.messages).match(/<EMAIL_1_[0-9a-f]{8}>/)![0];
            return { choices: [{ message: { content: `Hi ${token.replace(/>/g, " >")}` }, finish_reason: "stop" }], usage: {} };
        });

        const { PiiMaskingError } = await import("@/lib/ai/piiMask");
        await expect(aiService.askAI("write to asha.rao@acme.example", "team-1", { disableGuardrails: true })).rejects.toThrow(PiiMaskingError);

        expect(mockOpenAICreate).toHaveBeenCalledTimes(1);
    });
});

describe("AIService - masking is each team's own setting", () => {
    const EMAIL = "asha.rao@acme.example";
    beforeEach(() => {
        vi.clearAllMocks();
        vi.stubEnv("LLM_PII_MASKING", "");
        vi.stubEnv("OPENAI_API_KEY", "test-key");
        mockPrisma.organizationPolicy.findUnique.mockImplementation(async ({ where }: any) => ({ maskAiPersonalData: where.organizationId === "team-on" }));
        mockPrisma.team.findUnique.mockResolvedValue({ aiConfig: { providers: { openai: { apiKey: "test-key", model: "gpt-4o-mini" } } } });
        mockOpenAICreate.mockImplementation(async ({ messages }: any) => ({
            choices: [{ message: { content: `Draft for ${messages[messages.length - 1].content}` } }],
            usage: { prompt_tokens: 10, completion_tokens: 5 },
        }));
        mockOpenAIEmbeddingsCreate.mockResolvedValue({ data: [{ embedding: [0.1] }], usage: { prompt_tokens: 5 } });
        mockOpenAIImagesGenerate.mockResolvedValue({ data: [{ b64_json: Buffer.from("img").toString("base64") }] });
    });
    afterEach(() => {
        vi.unstubAllEnvs();
        mockPrisma.organizationPolicy.findUnique.mockReset();
    });

    it("masks for the team that switched it on and not for the other, in overlapping calls, and both drafts read normally", async () => {
        const out = await Promise.all(["team-on", "team-off"].map((team) => aiService.askAI(`For ${team}: write to ${EMAIL}`, team, { disableGuardrails: true })));
        const sent = mockOpenAICreate.mock.calls.map(([req]: any) => JSON.stringify(req.messages));
        expect(sent.find((s: string) => s.includes("team-on"))).not.toContain(EMAIL);
        expect(sent.find((s: string) => s.includes("team-off"))).toContain(EMAIL);
        for (const text of out) expect(text).toContain(EMAIL);
    });

    it("masks an unbilled call for the team whose data it is, and a billed call always follows the billed team", async () => {
        await aiService.askAI(`write to ${EMAIL}`, undefined, { disableGuardrails: true, dataTeamId: "team-on" });
        await aiService.askAI(`write to ${EMAIL}`, "team-on", { disableGuardrails: true, dataTeamId: "team-off" });
        for (const [req] of mockOpenAICreate.mock.calls) expect(JSON.stringify(req.messages)).not.toContain(EMAIL);
        expect(mockOpenAICreate).toHaveBeenCalledTimes(2);
    });

    it("follows the same setting for embeddings and images", async () => {
        for (const team of ["team-on", "team-off"]) {
            await aiService.getEmbeddings(`mail ${EMAIL}`, team);
            await aiService.generateImage(`A poster for ${EMAIL}`, team);
        }
        expect(mockOpenAIEmbeddingsCreate.mock.calls.map(([req]: any) => String(req.input).includes(EMAIL))).toEqual([false, true]);
        expect(mockOpenAIImagesGenerate.mock.calls.map(([req]: any) => String(req.prompt).includes(EMAIL))).toEqual([false, true]);
    });

    it("sends nothing unmasked when the setting cannot be read", async () => {
        mockPrisma.organizationPolicy.findUnique.mockRejectedValue(new Error("database unavailable"));
        await aiService.askAI(`write to ${EMAIL}`, "team-off", { disableGuardrails: true });
        expect(JSON.stringify(mockOpenAICreate.mock.calls[0][0].messages)).not.toContain(EMAIL);
    });
});

describe("AIService.getRagEmbedding - embeddings-only key", () => {
    beforeEach(() => {
        vi.clearAllMocks();
        vi.stubEnv("OPENAI_API_KEY", "");
        vi.stubEnv("DEEPSEEK_API_KEY", "deepseek-key");
        vi.stubEnv("EMBEDDINGS_OPENAI_API_KEY", "embed-key");
        mockPrisma.team.findUnique.mockResolvedValue({ aiConfig: {} });
        mockOpenAIEmbeddingsCreate.mockResolvedValue({ data: [{ embedding: [0.1] }], usage: { prompt_tokens: 5 } });
    });
    afterEach(() => vi.unstubAllEnvs());

    it("embeds with that key when neither the team nor the platform has an OpenAI one", async () => {
        await expect(aiService.getRagEmbedding("hello", "team-1")).resolves.toEqual([0.1]);
        expect(llmCtorOptions.openai.apiKey).toBe("embed-key");
    });

    it("prefers the team's own OpenAI key", async () => {
        mockPrisma.team.findUnique.mockResolvedValue({ aiConfig: { providers: { openai: { apiKey: "team-key" } } } });
        await aiService.getRagEmbedding("hello", "team-1");
        expect(llmCtorOptions.openai.apiKey).toBe("team-key");
    });

    it("is used rather than the platform's text key", async () => {
        vi.stubEnv("OPENAI_API_KEY", "platform-key");
        await aiService.getRagEmbedding("hello", "team-1");
        expect(llmCtorOptions.openai.apiKey).toBe("embed-key");
    });

    it("asks for vectors that fit the columns, whichever 3rd-generation model is set", async () => {
        vi.stubEnv("OPENAI_EMBEDDING_MODEL", "text-embedding-3-large");
        await aiService.getRagEmbedding("hello", "team-1");
        expect(mockOpenAIEmbeddingsCreate).toHaveBeenCalledWith(expect.objectContaining({ dimensions: 1536 }));
    });

    it("does not make OpenAI a text provider", async () => {
        expect((await loadTeamProviders("team-1")).openai).toBeUndefined();
    });
});
