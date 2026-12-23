import { beforeEach, describe, expect, it, vi } from "vitest";

const { db } = vi.hoisted(() => ({ db: { $queryRaw: vi.fn(), $executeRaw: vi.fn(), sequenceStepRun: { updateMany: vi.fn() } } }));
vi.mock("@/lib/db", () => ({ prisma: db }));

import { heldLeads, leadGate, wakeHeldWork } from "./leadGate";

const now = new Date("2026-12-22T10:00:00Z");
const inMinutes = (m: number) => new Date(now.getTime() + m * 60_000);

// Who is held is decided in SQL and proven in leadGate.db.test.ts. These cover what the answer means.
beforeEach(() => {
    vi.resetAllMocks();
    vi.useFakeTimers({ now });
    return () => { vi.useRealTimers(); };
});

describe("leadGate", () => {
    it("lets a lead go when nothing holds it", async () => {
        db.$queryRaw.mockResolvedValue([]);
        await expect(leadGate({ leadId: "lead-1" })).resolves.toEqual({ go: true });
        expect(db.$queryRaw).toHaveBeenCalledOnce();
    });

    it.each(["REVIEW", "REJECT", "NOT_READY"])("holds a %s lead for a day", async (verdict) => {
        db.$queryRaw.mockResolvedValue([{ leadId: "lead-1", verdict }]);
        await expect(leadGate({ leadId: "lead-1" })).resolves.toEqual({ go: false, reason: "LEAD_CHECK_HELD", retryAt: inMinutes(24 * 60) });
    });

    it.each([null, "WAITING"])("asks again in ten minutes when the verdict is %s", async (verdict) => {
        db.$queryRaw.mockResolvedValue([{ leadId: "lead-1", verdict }]);
        await expect(leadGate({ leadId: "lead-1" })).resolves.toEqual({ go: false, reason: "LEAD_CHECK_WAITING", retryAt: inMinutes(10) });
    });

    it("throws when the database cannot be read, so nothing is sent on an error", async () => {
        db.$queryRaw.mockRejectedValue(new Error("connection lost"));
        await expect(leadGate({ leadId: "lead-1" })).rejects.toThrow("connection lost");
    });
});

describe("heldLeads", () => {
    it("names the held leads of a list, and asks nothing for an empty one", async () => {
        db.$queryRaw.mockResolvedValue([{ leadId: "lead-2", verdict: "REVIEW" }]);
        expect([...(await heldLeads(["lead-1", "lead-2"])).keys()]).toEqual(["lead-2"]);
        await heldLeads([]);
        expect(db.$queryRaw).toHaveBeenCalledOnce();
    });
});

describe("wakeHeldWork", () => {
    it("makes held jobs and held sequence steps due now", async () => {
        await wakeHeldWork(["lead-1", "lead-2"]);
        expect(db.$executeRaw).toHaveBeenCalledOnce();
        expect(db.sequenceStepRun.updateMany).toHaveBeenCalledExactlyOnceWith({
            where: { status: "SCHEDULED", errorCode: "LEAD_CHECK", leadId: { in: ["lead-1", "lead-2"] } },
            data: { scheduledAt: now },
        });
    });

    it("splits a long list and does nothing for an empty one", async () => {
        await wakeHeldWork([]);
        expect(db.$executeRaw).not.toHaveBeenCalled();
        await wakeHeldWork(Array.from({ length: 1001 }, (_, i) => `lead-${i}`));
        expect(db.sequenceStepRun.updateMany.mock.calls.map(([call]) => call.where.leadId.in.length)).toEqual([500, 500, 1]);
    });
});
