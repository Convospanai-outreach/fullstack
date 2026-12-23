import { beforeEach, describe, expect, it, vi } from "vitest";

const { mockPrisma, mockJobQueueEnqueue, mockSubmitBatch, mockPollBatch } = vi.hoisted(() => ({
    mockPrisma: {
        job: { count: vi.fn() },
        aiDraftBatch: { findUnique: vi.fn(), findMany: vi.fn() },
        aiDraftBatchItem: { findMany: vi.fn() },
    },
    mockJobQueueEnqueue: vi.fn(),
    mockSubmitBatch: vi.fn(),
    mockPollBatch: vi.fn(),
}));

vi.mock("@/lib/db", () => ({ prisma: mockPrisma }));
vi.mock("@/lib/logger", () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));
vi.mock("@/lib/queue", async () => {
    const actual = await vi.importActual<any>("@/lib/queue");
    return { ...actual, JobQueue: { enqueue: mockJobQueueEnqueue } };
});
vi.mock("@/lib/ai/batchDraftService", () => ({
    submitBatch: mockSubmitBatch,
    pollBatch: mockPollBatch,
}));

import { handleEmailDraftBatchSubmit, handleEmailDraftBatchPoll } from "../emailDraftBatchHandlers";

describe("handleEmailDraftBatchSubmit", () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mockPrisma.job.count.mockResolvedValue(0);
        mockPrisma.aiDraftBatch.findMany.mockResolvedValue([{ id: "db-batch-1" }]);
    });

    it("waits while another submit of the campaign runs", async () => {
        mockPrisma.job.count.mockImplementation(async ({ where }: any) => (where.type === "EMAIL_DRAFT_BATCH_SUBMIT" ? 2 : 0));

        await expect(handleEmailDraftBatchSubmit({ campaignId: "campaign-1", teamId: "team-1" } as any)).resolves.toEqual({ deferred: true });
        expect(mockSubmitBatch).not.toHaveBeenCalled();
        expect(mockJobQueueEnqueue.mock.calls.map(([type]) => type)).toEqual(["EMAIL_DRAFT_BATCH_SUBMIT"]);
    });

    it("submits the batch and enqueues the first poll", async () => {
        mockSubmitBatch.mockResolvedValue({ batchId: "db-batch-1", itemCount: 2, heldLeadIds: [] });

        const result = await handleEmailDraftBatchSubmit({ campaignId: "campaign-1", teamId: "team-1" } as any);

        expect(mockSubmitBatch).toHaveBeenCalledWith("campaign-1", "team-1");
        expect(mockJobQueueEnqueue).toHaveBeenCalledWith(
            "EMAIL_DRAFT_BATCH_POLL",
            { campaignId: "campaign-1", teamId: "team-1", batchId: "db-batch-1" },
            expect.objectContaining({ teamId: "team-1" })
        );
        expect(mockJobQueueEnqueue).toHaveBeenCalledOnce();
        expect(result).toEqual({ batchId: "db-batch-1" });
    });

    const heldJob = ["email_sending", { leadId: "lead-1", campaignId: "campaign-1", teamId: "team-1" }, { teamId: "team-1", idempotencyKey: "batch_email_campaign-1_lead-1" }];

    it("gives a lead the lead check holds its own send job, which waits there, before the first poll", async () => {
        mockSubmitBatch.mockResolvedValue({ batchId: "db-batch-1", itemCount: 1, heldLeadIds: ["lead-1"] });

        await handleEmailDraftBatchSubmit({ campaignId: "campaign-1", teamId: "team-1" } as any);

        expect(mockJobQueueEnqueue.mock.calls[0]).toEqual(heldJob);
        expect(mockJobQueueEnqueue.mock.calls[1]![0]).toBe("EMAIL_DRAFT_BATCH_POLL");
    });

    it("queues one email for a lead that was held at first and is in the batch after a retry", async () => {
        const keys = () => mockJobQueueEnqueue.mock.calls.filter(([type]) => type === "email_sending").map(([, , options]) => options.idempotencyKey);
        mockSubmitBatch.mockResolvedValueOnce({ batchId: "db-batch-1", itemCount: 1, heldLeadIds: ["lead-1", "lead-2"] });
        mockJobQueueEnqueue.mockResolvedValueOnce({}).mockRejectedValueOnce(new Error("database is down"));
        await expect(handleEmailDraftBatchSubmit({ campaignId: "campaign-1", teamId: "team-1" } as any)).rejects.toThrow("database is down");
        const [held] = keys();

        // The job is tried again after lead-1 became Pass.
        mockSubmitBatch.mockResolvedValueOnce({ batchId: "db-batch-2", itemCount: 2, heldLeadIds: ["lead-2"] });
        await handleEmailDraftBatchSubmit({ campaignId: "campaign-1", teamId: "team-1" } as any);
        mockJobQueueEnqueue.mockClear();
        mockPollBatch.mockResolvedValue({ ready: true });
        mockPrisma.aiDraftBatchItem.findMany.mockResolvedValue([{ leadId: "lead-1", status: "succeeded", subject: "Hi", body: "Hello" }]);
        await handleEmailDraftBatchPoll({ campaignId: "campaign-1", teamId: "team-1", batchId: "db-batch-2" } as any);
        // The queue keeps one job per key.
        expect(keys()).toEqual([held]);
    });

    it("polls nothing when every lead is held", async () => {
        mockPrisma.aiDraftBatch.findMany.mockResolvedValue([]);
        mockSubmitBatch.mockResolvedValue({ batchId: null, itemCount: 0, heldLeadIds: ["lead-1"] });

        await expect(handleEmailDraftBatchSubmit({ campaignId: "campaign-1", teamId: "team-1" } as any)).resolves.toEqual({ batchId: null });
        expect(mockJobQueueEnqueue.mock.calls).toEqual([heldJob]);
    });
});

describe("handleEmailDraftBatchPoll", () => {
    beforeEach(() => {
        vi.clearAllMocks();
    });

    it("reschedules itself with backoff when the batch is not ready yet", async () => {
        mockPollBatch.mockResolvedValue({ ready: false });
        mockPrisma.aiDraftBatch.findUnique.mockResolvedValue({ pollAttempts: 0 });

        const result = await handleEmailDraftBatchPoll({
            campaignId: "campaign-1",
            teamId: "team-1",
            batchId: "db-batch-1",
        } as any);

        expect(mockJobQueueEnqueue).toHaveBeenCalledWith(
            "EMAIL_DRAFT_BATCH_POLL",
            { campaignId: "campaign-1", teamId: "team-1", batchId: "db-batch-1" },
            expect.objectContaining({ teamId: "team-1" })
        );
        expect(result).toMatchObject({ deferred: true });
    });

    it("asks for as long as the provider may take, 24 hours", async () => {
        vi.useFakeTimers({ now: 0, toFake: ["Date"] });
        mockPollBatch.mockResolvedValue({ ready: false });
        let hours = 5 / 60;
        for (let pollAttempts = 1; hours < 24; pollAttempts++) {
            mockPrisma.aiDraftBatch.findUnique.mockResolvedValue({ pollAttempts });
            const { nextPollInMs } = (await handleEmailDraftBatchPoll({ campaignId: "campaign-1", teamId: "team-1", batchId: "db-batch-1" } as any)) as any;
            expect(nextPollInMs).toBeLessThanOrEqual(3_600_000);
            hours += nextPollInMs / 3_600_000;
        }
        vi.useRealTimers();
    });

    it("gives up after exceeding the max poll attempts", async () => {
        mockPollBatch.mockResolvedValue({ ready: false });
        mockPrisma.aiDraftBatch.findUnique.mockResolvedValue({ pollAttempts: 30 });

        await expect(
            handleEmailDraftBatchPoll({ campaignId: "campaign-1", teamId: "team-1", batchId: "db-batch-1" } as any)
        ).rejects.toThrow("did not complete within the polling window");
    });

    it("enqueues an email_sending job per item once ready, with precomputedDraft only for succeeded items", async () => {
        mockPollBatch.mockResolvedValue({ ready: true });
        mockPrisma.aiDraftBatchItem.findMany.mockResolvedValue([
            { leadId: "lead-1", status: "succeeded", subject: "Hi", body: "Hello" },
            { leadId: "lead-2", status: "failed", subject: null, body: null },
        ]);

        const result = await handleEmailDraftBatchPoll({
            campaignId: "campaign-1",
            teamId: "team-1",
            batchId: "db-batch-1",
        } as any);

        expect(mockJobQueueEnqueue).toHaveBeenCalledWith(
            "email_sending",
            expect.objectContaining({ leadId: "lead-1", precomputedDraft: { subject: "Hi", body: "Hello" } }),
            expect.objectContaining({ idempotencyKey: "batch_email_campaign-1_lead-1" })
        );
        expect(mockJobQueueEnqueue).toHaveBeenCalledWith(
            "email_sending",
            expect.not.objectContaining({ precomputedDraft: expect.anything() }),
            expect.objectContaining({ idempotencyKey: "batch_email_campaign-1_lead-2" })
        );
        expect(result).toEqual({ batchId: "db-batch-1", itemsProcessed: 2 });
    });
});
