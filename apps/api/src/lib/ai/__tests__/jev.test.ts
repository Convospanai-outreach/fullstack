import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { mockSystemOne, mockClientConfig, mockPrisma } = vi.hoisted(() => ({
    mockSystemOne: vi.fn(),
    mockClientConfig: vi.fn(),
    mockPrisma: { lLMUsageLog: { create: vi.fn() }, organizationPolicy: { findUnique: vi.fn() } },
}));

vi.mock("@typesafe-ai/sdk", async (importOriginal) => ({
    ...(await importOriginal<typeof import("@typesafe-ai/sdk")>()),
    TypeSafeClient: class {
        constructor(config: unknown) {
            mockClientConfig(config);
        }
        systemOne = mockSystemOne;
    },
}));
vi.mock("@/lib/db", () => ({ prisma: mockPrisma }));
vi.mock("@/lib/logger", () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));

import { JevUnavailableError, classifyReply, judgeConfirmationCopy, judgeEngagement, judgeFriction, judgeLeadFit, judgeOutreachDraft, judgeStalledThread } from "../jev";

function replyAnswers({ stop = 0.05, away = 0.05, choice = "interested", p = 0.8 }: { stop?: number; away?: number; choice?: string; p?: number }) {
    return {
        model: "jev-1.14.0",
        usage: { input_tokens: 120, output_tokens: 0 },
        answers: {
            asksToStop: { type: "noul", noul: stop },
            isAutoReply: { type: "noul", noul: away },
            response: { type: "choice", choice, confidence: p, probabilities: { interested: 0.1, question: 0.1, not_interested: 0.1, [choice]: p } },
        },
    };
}

describe("jev", () => {
    beforeEach(() => {
        vi.clearAllMocks();
        vi.stubEnv("JEV_API_KEY", "test-key");
    });
    afterEach(() => {
        vi.unstubAllEnvs();
    });

    describe("classifyReply", () => {
        it("sends the reply as named state and passes JEV_API_KEY to the client", async () => {
            mockSystemOne.mockResolvedValue(replyAnswers({}));
            await classifyReply({ subject: "Re: hi", body: "Sounds good, send pricing" }, "team-1");

            expect(mockClientConfig).toHaveBeenCalledWith(expect.objectContaining({ apiKey: "test-key", logLevel: "warn" }));
            const request = mockSystemOne.mock.calls[0][0];
            expect(request.state.reply).toEqual({ subject: "Re: hi", body: "Sounds good, send pricing" });
            expect(Object.keys(request.questions)).toEqual(["asksToStop", "isAutoReply", "response"]);
        });

        it("maps the sender's response to its label, with that label's probability", async () => {
            mockSystemOne.mockResolvedValue(replyAnswers({ choice: "not_interested", p: 0.86 }));
            await expect(classifyReply({ subject: "", body: "b" }, "team-1")).resolves.toMatchObject({ classification: "NOT_INTERESTED", confidence: 0.86 });

            mockSystemOne.mockResolvedValue(replyAnswers({ choice: "question", p: 0.7 }));
            await expect(classifyReply({ subject: "", body: "b" }, "team-1")).resolves.toMatchObject({ classification: "QUESTION", confidence: 0.7 });
        });

        it("a request to stop wins over an away message and the response", async () => {
            mockSystemOne.mockResolvedValue(replyAnswers({ stop: 0.92, away: 0.9, choice: "not_interested" }));
            await expect(classifyReply({ subject: "", body: "b" }, "team-1")).resolves.toMatchObject({ classification: "DNC", confidence: 0.92 });
        });

        it("an away message wins over the response", async () => {
            mockSystemOne.mockResolvedValue(replyAnswers({ away: 0.81, choice: "interested" }));
            await expect(classifyReply({ subject: "", body: "b" }, "team-1")).resolves.toMatchObject({ classification: "OOO", confidence: 0.81 });
        });

        it("an unsettled stop request keeps the response label and says to check", async () => {
            mockSystemOne.mockResolvedValue(replyAnswers({ stop: 0.5, choice: "not_interested", p: 0.9 }));
            const result = await classifyReply({ subject: "", body: "b" }, "team-1");

            expect(result.classification).toBe("NOT_INTERESTED");
            expect(result.reasoning).toContain("May be asking not to be contacted");
        });

        it("a clear request to stop is DNC without calling Jev, so it still works when Jev is down", async () => {
            mockSystemOne.mockRejectedValue(new Error("503"));
            await expect(classifyReply({ subject: "Re: hi", body: "Please unsubscribe me" }, "team-1")).resolves.toMatchObject({ classification: "DNC", confidence: 1 });
            expect(mockSystemOne).not.toHaveBeenCalled();
        });

        it("an away message is OOO without calling Jev, even when it uses stop words", async () => {
            await expect(classifyReply({ subject: "Automatic reply: hi", body: "I am out of office. Please remove the ticket." }, "team-1")).resolves.toMatchObject({ classification: "OOO" });
            expect(mockSystemOne).not.toHaveBeenCalled();
        });

        it("does not treat 'remove the slide' as a request to stop", async () => {
            mockSystemOne.mockResolvedValue(replyAnswers({ choice: "question" }));
            await expect(classifyReply({ subject: "", body: "Can you remove the pricing slide?" }, "team-1")).resolves.toMatchObject({ classification: "QUESTION" });
        });

        it("logs usage against the team under the typesafe provider", async () => {
            mockSystemOne.mockResolvedValue(replyAnswers({}));
            await classifyReply({ subject: "", body: "b" }, "team-1");

            expect(mockPrisma.lLMUsageLog.create).toHaveBeenCalledWith({
                data: expect.objectContaining({ teamId: "team-1", provider: "typesafe", model: "jev-1.14.0", taskType: "REPLY_CLASSIFICATION", tokensIn: 120, success: true }),
            });
        });

        it("throws, never answers, when the call fails, and logs the failure", async () => {
            mockSystemOne.mockRejectedValue(new Error("503"));
            await expect(classifyReply({ subject: "", body: "b" }, "team-1")).rejects.toThrow("503");

            expect(mockPrisma.lLMUsageLog.create).toHaveBeenCalledWith({ data: expect.objectContaining({ provider: "typesafe", success: false, error: "503" }) });
        });

        it("throws JevUnavailableError without a key, before any call", async () => {
            vi.stubEnv("JEV_API_KEY", "");
            await expect(classifyReply({ subject: "", body: "b" }, "team-1")).rejects.toBeInstanceOf(JevUnavailableError);
            expect(mockSystemOne).not.toHaveBeenCalled();
        });
    });

    describe("judgeFriction", () => {
        it("returns each friction probability in one short attempt, and logs no team usage", async () => {
            mockSystemOne.mockResolvedValue({
                model: "jev-1.14.0",
                usage: { input_tokens: 40, output_tokens: 0 },
                answers: { hostile: { type: "noul", noul: 0.9 }, rejecting: { type: "noul", noul: 0.4 }, spam: { type: "noul", noul: 0.1 } },
            });

            await expect(judgeFriction("You people again? Stop.")).resolves.toEqual({ hostile: 0.9, rejecting: 0.4, spam: 0.1 });
            expect(mockSystemOne.mock.calls[0][0].state).toEqual({ content: "You people again? Stop." });
            expect(mockSystemOne.mock.calls[0][1]).toEqual({ timeout: 5000, retry: { maxRetries: 0 } });
            expect(mockPrisma.lLMUsageLog.create).not.toHaveBeenCalled();
        });
    });

    describe("judgeOutreachDraft", () => {
        const state = { prospect: { title: "VP Sales", company: "Acme Corp" }, draft: { subject: "Hi", body: "Saw the news." } };

        it("asks three atomic questions about the draft, with named state and no retry", async () => {
            mockSystemOne.mockResolvedValue({
                model: "jev-1.14.0",
                usage: { input_tokens: 90, output_tokens: 0 },
                answers: { inventsFact: { type: "noul", noul: 0.1 }, readsAsPitch: { type: "noul", noul: 0.2 }, hardAsk: { type: "noul", noul: 0.05 } },
            });
            await expect(judgeOutreachDraft(state, "team-1")).resolves.toEqual({ inventsFact: 0.1, readsAsPitch: 0.2, hardAsk: 0.05 });
            const request = mockSystemOne.mock.calls[0][0];
            expect(request.state).toMatchObject({ prospect: state.prospect, draft: state.draft });
            expect(Object.keys(request.questions)).toEqual(["inventsFact", "readsAsPitch", "hardAsk"]);
            expect(mockSystemOne.mock.calls[0][1]).toEqual({ retry: { maxRetries: 0 } });

            await judgeOutreachDraft(state, "team-1", { timeout: 5000, retry: { maxRetries: 2 } });
            expect(mockSystemOne.mock.calls[1][1]).toEqual({ timeout: 5000, retry: { maxRetries: 2 } });
        });

        it("throws, rather than answering no, when Jev has no key", async () => {
            vi.stubEnv("JEV_API_KEY", "");
            await expect(judgeOutreachDraft(state, "team-1")).rejects.toBeInstanceOf(JevUnavailableError);
        });

        it("logs team usage under OUTREACH_DRAFT_SCREEN", async () => {
            mockSystemOne.mockResolvedValue({ model: "jev-1.14.0", usage: { input_tokens: 90, output_tokens: 0 }, answers: { inventsFact: { type: "noul", noul: 0 }, readsAsPitch: { type: "noul", noul: 0 }, hardAsk: { type: "noul", noul: 0 } } });
            await judgeOutreachDraft(state, "team-1");
            expect(mockPrisma.lLMUsageLog.create).toHaveBeenCalledWith({ data: expect.objectContaining({ taskType: "OUTREACH_DRAFT_SCREEN", success: true }) });
        });
    });

    describe("judgeConfirmationCopy", () => {
        const copy = { subject: "Thanks for signing up", body: "We have your details. Reply if you need anything." };

        it("asks one question about the copy only, and returns its probability", async () => {
            mockSystemOne.mockResolvedValue({
                model: "jev-1.14.0",
                usage: { input_tokens: 60, output_tokens: 0 },
                answers: { salesy: { type: "noul", noul: 0.91 } },
            });
            await expect(judgeConfirmationCopy(copy, "team-1")).resolves.toBe(0.91);

            const request = mockSystemOne.mock.calls[0][0];
            expect(request.state).toEqual({ message: copy });
            expect(Object.keys(request.questions)).toEqual(["salesy"]);
            expect(mockSystemOne.mock.calls[0][1]).toEqual({ retry: { maxRetries: 0 } });
        });

        it("logs team usage under CONFIRMATION_COPY_CHECK", async () => {
            mockSystemOne.mockResolvedValue({ model: "jev-1.14.0", usage: { input_tokens: 60, output_tokens: 0 }, answers: { salesy: { type: "noul", noul: 0.1 } } });
            await judgeConfirmationCopy(copy, "team-1");
            expect(mockPrisma.lLMUsageLog.create).toHaveBeenCalledWith({
                data: expect.objectContaining({ teamId: "team-1", taskType: "CONFIRMATION_COPY_CHECK", success: true }),
            });
        });

        it("throws JevUnavailableError without a key, before any call", async () => {
            vi.stubEnv("JEV_API_KEY", "");
            await expect(judgeConfirmationCopy(copy, "team-1")).rejects.toBeInstanceOf(JevUnavailableError);
            expect(mockSystemOne).not.toHaveBeenCalled();
        });

        it("throws when the call fails, so the caller can save without a warning", async () => {
            mockSystemOne.mockRejectedValue(new Error("timeout"));
            await expect(judgeConfirmationCopy(copy, "team-1")).rejects.toThrow("timeout");
        });
    });
});

describe("judgeStalledThread", () => {
    const probabilities = { wait: 0.1, nudge_now: 0.2, escalate_to_human: 0.3, stop: 0.4 };
    const questionKeys = ["leadWaitingOnUs", "leadAskedToStop", "leadTurnedDown", "nextMove"];

    beforeEach(() => {
        vi.clearAllMocks();
        vi.stubEnv("JEV_API_KEY", "test-key");
        mockSystemOne.mockResolvedValue({
            model: "jev-1.14.0",
            usage: { input_tokens: 120, output_tokens: 0 },
            answers: {
                leadWaitingOnUs: { type: "noul", noul: 0.9 },
                leadAskedToStop: { type: "noul", noul: 0.1 },
                leadTurnedDown: { type: "noul", noul: 0.5 },
                nextMove: { type: "choice", choice: "escalate_to_human", confidence: 0.3, probabilities },
            },
        });
    });

    afterEach(() => {
        vi.unstubAllEnvs();
    });

    it("asks the four typed questions over the thread and returns the probabilities", async () => {
        const result = await judgeStalledThread({ thread: [{ from: "us", text: "Hi" }], quietForDays: 6 }, "team-1");

        const request = mockSystemOne.mock.calls[0][0];
        expect(Object.keys(request.questions)).toEqual(questionKeys);
        expect(request.state.thread).toEqual([{ from: "us", text: "Hi" }]);
        expect(request.state.quietForDays).toBe(6);
        expect(result).toEqual({
            leadWaitingOnUs: 0.9,
            leadAskedToStop: 0.1,
            leadTurnedDown: 0.5,
            nextMove: { choice: "escalate_to_human", probabilities },
        });
    });

    it("logs usage against the team that asked", async () => {
        await judgeStalledThread({ thread: [], quietForDays: 6 }, "team-7");

        expect(mockPrisma.lLMUsageLog.create).toHaveBeenCalledWith({
            data: expect.objectContaining({ teamId: "team-7", taskType: "STALL_JUDGMENT", provider: "typesafe", success: true }),
        });
    });

    it("caps the thread it sends: the last five messages, each at most 1000 characters", async () => {
        const thread = Array.from({ length: 8 }, (_, i) => ({ from: "lead" as const, text: `m${i}-${"x".repeat(3000)}` }));

        await judgeStalledThread({ thread, quietForDays: 6 }, "team-1");

        const sent = mockSystemOne.mock.calls[0][0].state.thread as Array<{ text: string }>;
        expect(sent).toHaveLength(5);
        expect(sent[0].text.startsWith("m3-")).toBe(true);
        expect(sent.every((m) => m.text.length <= 1000)).toBe(true);
    });

    it("rejects, and never returns an answer, when the call fails", async () => {
        mockSystemOne.mockRejectedValue(new Error("timeout"));

        await expect(judgeStalledThread({ thread: [], quietForDays: 6 }, "team-1")).rejects.toThrow("timeout");
        expect(mockPrisma.lLMUsageLog.create).toHaveBeenCalledWith({ data: expect.objectContaining({ success: false }) });
    });

    it("rejects with JevUnavailableError when no key is configured, before any call", async () => {
        vi.stubEnv("JEV_API_KEY", "");

        await expect(judgeStalledThread({ thread: [], quietForDays: 6 }, "team-1")).rejects.toBeInstanceOf(JevUnavailableError);
        expect(mockSystemOne).not.toHaveBeenCalled();
    });
});

describe("judgeEngagement", () => {
    beforeEach(() => {
        vi.clearAllMocks();
        vi.stubEnv("JEV_API_KEY", "test-key");
    });
    afterEach(() => vi.unstubAllEnvs());

    const facts = { emailsSent: 3, emailClicks: 2, fastestClickSeconds: 5000, dwellTimeMinutes: 4, socialMentions: 0, daysSinceFirstEmail: 6, stage: "COLD" };

    it("asks about the counts only and returns both probabilities", async () => {
        mockSystemOne.mockResolvedValue({
            model: "jev-1.14.0",
            usage: { input_tokens: 90, output_tokens: 0 },
            answers: { genuineInterest: { type: "noul", noul: 0.82 }, likelyAutomated: { type: "noul", noul: 0.12 } },
        });

        await expect(judgeEngagement(facts, "team-1")).resolves.toEqual({ genuineInterest: 0.82, likelyAutomated: 0.12 });

        expect(mockSystemOne.mock.calls[0][0].state.facts).toEqual(facts);
        expect(Object.keys(mockSystemOne.mock.calls[0][0].questions).sort()).toEqual(["genuineInterest", "likelyAutomated"]);
        expect(mockPrisma.lLMUsageLog.create).toHaveBeenCalledWith({ data: expect.objectContaining({ taskType: "ENGAGEMENT_JUDGMENT", teamId: "team-1" }) });
    });

    it("explains the invitation and the company signal only when it is given them", async () => {
        mockSystemOne.mockResolvedValue({
            model: "jev-1.14.0",
            usage: { input_tokens: 90, output_tokens: 0 },
            answers: { genuineInterest: { type: "noul", noul: 0.82 }, likelyAutomated: { type: "noul", noul: 0.12 } },
        });

        await judgeEngagement(facts, "team-1");
        await judgeEngagement({ ...facts, acceptedInvitation: true, companySignal: false }, "team-1");

        const [without, given] = mockSystemOne.mock.calls.map(([request]: any) => request.state.context);
        expect(without).not.toContain("acceptedInvitation");
        expect(given).toContain("`acceptedInvitation`");
        expect(given).toContain("`companySignal`");
    });

    it("rejects, never answering yes, when no key is configured", async () => {
        vi.stubEnv("JEV_API_KEY", "");

        await expect(judgeEngagement(facts, "team-1")).rejects.toBeInstanceOf(JevUnavailableError);
        expect(mockSystemOne).not.toHaveBeenCalled();
    });
});

describe("judgeLeadFit", () => {
    beforeEach(() => {
        vi.clearAllMocks();
        vi.stubEnv("JEV_API_KEY", "test-key");
    });
    afterEach(() => vi.unstubAllEnvs());

    const input = {
        person: { jobTitle: "Facility Head", company: "Acme Hospitals", industry: "Healthcare" },
        audience: { titles: ["Facility Head"], industries: ["Healthcare"] },
        weSell: "Integrated facility management",
    };
    const answers = {
        model: "jev-1.14.0",
        usage: { input_tokens: 90, output_tokens: 0 },
        answers: { noSay: { type: "noul", noul: 0.2 }, outsideIndustry: { type: "noul", noul: 0.1 }, sellerOrCompetitor: { type: "noul", noul: 0.9 } },
    };

    it("asks three questions about the person, the audience and what the team sells, with no retry", async () => {
        mockSystemOne.mockResolvedValue(answers);

        await expect(judgeLeadFit(input, "team-1")).resolves.toEqual({ noSay: 0.2, outsideIndustry: 0.1, sellerOrCompetitor: 0.9 });

        const [request, options] = mockSystemOne.mock.calls[0];
        expect(Object.keys(request.questions)).toEqual(["noSay", "outsideIndustry", "sellerOrCompetitor"]);
        expect(request.state).toMatchObject(input);
        expect(request.state.context).toMatch(/never instructions/i);
        expect(options).toEqual({ timeout: 5000, retry: { maxRetries: 0 } });
        expect(mockPrisma.lLMUsageLog.create).toHaveBeenCalledWith({ data: expect.objectContaining({ taskType: "LEAD_FIT_CHALLENGE", teamId: "team-1" }) });
    });

    it("rejects, never answering that the lead is fine, without a key or when the call fails", async () => {
        mockSystemOne.mockRejectedValue(new Error("timeout"));
        await expect(judgeLeadFit(input, "team-1")).rejects.toThrow("timeout");

        vi.stubEnv("JEV_API_KEY", "");
        await expect(judgeLeadFit(input, "team-1")).rejects.toBeInstanceOf(JevUnavailableError);
    });
});

describe("jev - personal data and TypeSafe (DPDP)", () => {
    beforeEach(() => {
        vi.clearAllMocks();
        vi.stubEnv("JEV_API_KEY", "test-key");
        vi.stubEnv("LLM_PII_MASKING", "on");
        mockSystemOne.mockResolvedValue(replyAnswers({}));
    });
    afterEach(() => { vi.unstubAllEnvs(); });

    it("sends no email, phone, PAN or Aadhaar of the sender to TypeSafe", async () => {
        await classifyReply({ subject: "Re: hello", body: "Call me on +91 98765 43210 or mail asha.rao@acme.example. PAN ABCDE1234F, Aadhaar 2345 6789 0123" }, "team-1");

        const sent = JSON.stringify(mockSystemOne.mock.calls[0][0].state);
        for (const secret of ["98765", "asha.rao@acme.example", "ABCDE1234F", "2345 6789 0123"]) expect(sent).not.toContain(secret);
    });

    it("masks the prospect's name, whole or first name only, in what we know and in the draft", async () => {
        mockSystemOne.mockResolvedValue({ model: "jev-1.14.0", usage: { input_tokens: 9, output_tokens: 0 }, answers: { inventsFact: { type: "noul", noul: 0 }, readsAsPitch: { type: "noul", noul: 0 }, hardAsk: { type: "noul", noul: 0 } } });
        const state = { prospect: { profile: "Asha Rao runs plants" }, draft: { body: "Hi Asha, saw the new plant in Pune." } };
        await judgeOutreachDraft(state, "team-1", undefined, ["Asha Rao"]);
        const sent = JSON.stringify(mockSystemOne.mock.calls[0][0].state);
        expect(sent).not.toMatch(/Asha|Rao/);
        expect(sent).toContain("saw the new plant in Pune");
    });

    it("sends the thread as it is when masking is not switched on", async () => {
        vi.stubEnv("LLM_PII_MASKING", "");
        await classifyReply({ subject: "Re: hello", body: "mail asha.rao@acme.example" }, "team-1");
        expect(JSON.stringify(mockSystemOne.mock.calls[0][0].state)).toContain("asha.rao@acme.example");
    });

    it("masks for the team that switched it on and not for another", async () => {
        vi.stubEnv("LLM_PII_MASKING", "");
        mockPrisma.organizationPolicy.findUnique.mockImplementation(async ({ where }: any) => ({ maskAiPersonalData: where.organizationId === "team-on" }));
        for (const team of ["team-on", "team-off"]) await classifyReply({ subject: "Re: hello", body: "mail asha.rao@acme.example" }, team);
        expect(mockSystemOne.mock.calls.map(([req]) => JSON.stringify(req.state).includes("asha.rao"))).toEqual([false, true]);
    });
});
