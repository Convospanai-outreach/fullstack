import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { enqueue } = vi.hoisted(() => ({ enqueue: vi.fn() }));
vi.mock("@/lib/queue", () => ({ JobQueue: { enqueue } }));

import { queueBatchSubmit } from "../batchSubmitJob";

describe("queueBatchSubmit", () => {
    beforeEach(() => { enqueue.mockReset().mockResolvedValue({}); vi.useFakeTimers({ toFake: ["Date"] }); });
    afterEach(() => { vi.useRealTimers(); });

    const askAt = async (time: string, campaignId = "campaign-1") => {
        vi.setSystemTime(`2026-12-23T${time}Z`);
        await queueBatchSubmit(campaignId, "team-1");
        const [type, payload, options] = enqueue.mock.lastCall!;
        expect([type, payload, options.teamId]).toEqual(["EMAIL_DRAFT_BATCH_SUBMIT", { campaignId, teamId: "team-1" }, "team-1"]);
        return { key: options.idempotencyKey as string, wait: (options.processAt.getTime() - Date.now()) / 1000 };
    };

    it("gives asks close together one key, and each campaign its own", async () => {
        const { key } = await askAt("10:00:31");
        expect((await askAt("10:01:29")).key).toBe(key);
        expect((await askAt("10:01:29", "campaign-2")).key).not.toBe(key);
    });

    it("gives an ask made when that job runs, or later, a new key", async () => {
        const { key } = await askAt("10:00:31");
        expect((await askAt("10:02:00")).key).not.toBe(key);
    });

    it("waits 30 to 90 seconds, on both sides of the border between two keys", async () => {
        expect((await askAt("10:00:29.999")).wait).toBeCloseTo(30, 1);
        expect((await askAt("10:00:30")).wait).toBe(90);
    });

    it("passes a queue error on, so the job that asked is tried again", async () => {
        enqueue.mockRejectedValue(new Error("database is down"));
        await expect(queueBatchSubmit("campaign-1", "team-1")).rejects.toThrow("database is down");
    });
});
