/**
 * Many jobs written at once, against a real Postgres: a key that already has a job must be skipped, and the rows must
 * match what enqueue writes one at a time. Runs only against a throwaway loopback database.
 */
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const DISPOSABLE = ["/craftmyfunnel_api_ci", "/cmf_mcp_review"];
const target = (() => { try { return new URL(process.env["DATABASE_URL"] ?? ""); } catch { return null; } })();
const disposable = !!target && ["localhost", "127.0.0.1"].includes(target.hostname) && DISPOSABLE.includes(target.pathname);

describe.skipIf(!disposable)("JobQueue.enqueueMany with a real database", () => {
    let prisma: typeof import("@/lib/db")["prisma"];
    let JobQueue: typeof import("@/lib/queue")["JobQueue"];
    const teamId = `many-db-${randomUUID()}`;
    const job = (leadId: string) => ({ payload: { leadId, teamId }, idempotencyKey: `${teamId}_${leadId}` });

    beforeAll(async () => {
        ({ prisma } = await import("@/lib/db"));
        ({ JobQueue } = await import("@/lib/queue"));
        await prisma.team.create({ data: { id: teamId, name: "Many test" } });
    }, 60_000);

    afterAll(async () => {
        if (!prisma) return;
        await prisma.job.deleteMany({ where: { teamId } });
        await prisma.team.deleteMany({ where: { id: teamId } });
    }, 60_000);

    it("writes the same columns as enqueue, and skips keys that already have a job", async () => {
        const single = await JobQueue.enqueue("lead_enrichment", job("a").payload, { priority: 1, teamId, idempotencyKey: job("a").idempotencyKey });
        const created = await JobQueue.enqueueMany("lead_enrichment", [job("a"), job("b")], { priority: 1, teamId });
        expect(created).toHaveLength(1);

        const rows = await prisma.job.findMany({ where: { teamId } });
        expect(rows).toHaveLength(2);
        const many = rows.find((row) => row.id === created[0]!.id)!;
        const shape = ({ id, taskId, idempotencyKey, payload, processAt, createdAt, ...rest }: (typeof rows)[number]) => rest;
        expect(shape(many)).toEqual(shape(rows.find((row) => row.id === single.id)!));
        expect(many.payload).toMatchObject({ leadId: "b", teamId });
        expect(many.taskId).toMatch(/^task_/);
    });

    it("does nothing for no jobs", async () => {
        expect(await JobQueue.enqueueMany("lead_enrichment", [], { teamId })).toEqual([]);
    });
});
