/**
 * LinkedIn steps that have no sender end as a task for a person, against a real, migrated Postgres. The queue, the worker
 * and the LinkedIn runner are real; the browser and the AI writer are stand-ins. Same guard as sendCrash.db.test.ts.
 */
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const write = vi.hoisted(() => vi.fn());
const openPage = vi.hoisted(() => vi.fn());
vi.mock("@/lib/aiService", () => ({ aiService: { generateConnectionMessage: write, askAI: write } }));
vi.mock("@/modules/scraper-bridge/service/browserManager", () => ({ browserManager: { getPage: openPage, getBrowser: openPage } }));

const DISPOSABLE = ["/craftmyfunnel_api_ci", "/cmf_mcp_review"];
const target = (() => { try { return new URL(process.env["DATABASE_URL"] ?? ""); } catch { return null; } })();
const disposable = !!target && ["localhost", "127.0.0.1"].includes(target.hostname) && DISPOSABLE.includes(target.pathname);

const PROFILE = "https://www.linkedin.com/in/ravi";

describe.skipIf(!disposable)("a LinkedIn step in a campaign", () => {
    let prisma: typeof import("@/lib/db")["prisma"];
    let JobQueue: typeof import("@/lib/queue")["JobQueue"];
    let worker: typeof import("../job-processor")["worker"];
    const teams: string[] = [];
    const userId = `li-db-${randomUUID()}`;

    beforeAll(async () => {
        ({ prisma } = await import("@/lib/db"));
        ({ JobQueue } = await import("@/lib/queue"));
        ({ worker } = await import("../job-processor"));
        await prisma.user.create({ data: { id: userId, email: `${userId}@example.com`, name: "Asha" } });
    }, 60_000);

    beforeEach(() => {
        write.mockReset().mockResolvedValue("Hi Ravi, I liked your post on plant safety.");
        openPage.mockReset().mockRejectedValue(new Error("no browser"));
        for (const method of ["log", "warn", "error"] as const) vi.spyOn(console, method).mockImplementation(() => {});
    });

    afterAll(async () => {
        if (!prisma) return;
        const where = { teamId: { in: teams } };
        await prisma.job.deleteMany({ where: { OR: teams.map((id) => ({ payload: { path: ["teamId"], equals: id } })) } });
        await prisma.task.deleteMany({ where });
        await prisma.approvalRequest.deleteMany({ where });
        await prisma.lead.deleteMany({ where });
        await prisma.campaign.deleteMany({ where });
        await prisma.organizationPolicy.deleteMany({ where: { organizationId: { in: teams } } });
        await prisma.team.deleteMany({ where: { id: { in: teams } } });
        await prisma.user.deleteMany({ where: { id: userId } });
        await prisma.$disconnect();
    });

    async function queued(action: "VISIT" | "CONNECT" | "MESSAGE", { approval = false, owner = true } = {}) {
        const teamId = `li-db-${randomUUID()}`;
        teams.push(teamId);
        await prisma.team.create({ data: { id: teamId, name: "LinkedIn test" } });
        await prisma.organizationPolicy.create({ data: { organizationId: teamId, requiresMessageApproval: approval } });
        const campaign = await prisma.campaign.create({ data: { teamId, name: "Campaign", ownerId: owner ? userId : null } });
        const lead = await prisma.lead.create({ data: { teamId, campaignId: campaign.id, fullName: "Ravi", linkedIn: PROFILE, status: "QUEUED" } });
        const payload = { leadId: lead.id, url: PROFILE, action, teamId };
        const { id } = await JobQueue.enqueue("SEQUENCE_ACTION", payload, { teamId });
        const work = async (jobId = id) => {
            const { version } = await prisma.job.update({ where: { id: jobId }, data: { status: "running", startedAt: new Date(), attempts: { increment: 1 }, version: { increment: 1 } } });
            return worker.performJob({ jobId, version: version! });
        };
        return {
            id, teamId, lead, payload, work,
            tasks: () => prisma.task.findMany({ where: { teamId } }),
            leadNow: () => prisma.lead.findUniqueOrThrow({ where: { id: lead.id } }),
            nextJobs: () => prisma.job.findMany({ where: { id: { not: id }, payload: { path: ["leadId"], equals: lead.id } } }),
        };
    }

    it.each([["CONNECT", "Send connection request"], ["MESSAGE", "Send message"]] as const)("%s becomes one task with the written text, also when the worker died and ran it again", async (action, label) => {
        const step = await queued(action);
        await step.work();
        write.mockResolvedValue("Another wording");
        await step.work();

        expect(await step.tasks()).toEqual([expect.objectContaining({
            userId, leadId: step.lead.id, status: "TODO", title: `LinkedIn: ${label} to Ravi`,
            description: expect.stringMatching(/linkedin\.com\/in\/ravi[^]*Hi Ravi, I liked your post on plant safety\./),
        })]);
        // Nothing went out, so nothing may say that it did.
        expect((await step.leadNow()).status).toBe("QUEUED");
        expect(await prisma.message.count({ where: { leadId: step.lead.id } })).toBe(0);
        expect(await step.nextJobs()).toEqual([]);
    });

    it("makes the task only after approval, with the approved text", async () => {
        const step = await queued("CONNECT", { approval: true });
        await step.work();
        expect(await step.tasks()).toEqual([]);

        const held = await prisma.approvalRequest.findFirstOrThrow({ where: { teamId: step.teamId } });
        await prisma.approvalRequest.update({ where: { id: held.id }, data: { status: "APPROVED", payload: { ...(held.payload as object), body: "The approved note" } } });
        const { id } = await JobQueue.enqueue("SEQUENCE_ACTION", { ...step.payload, approvedMessageId: held.id }, { teamId: step.teamId });
        await step.work(id);

        expect(await step.tasks()).toEqual([expect.objectContaining({ description: expect.stringContaining("The approved note") })]);
        // Done with, so the approvals page does not ask about it again.
        expect((await prisma.approvalRequest.findUniqueOrThrow({ where: { id: held.id } })).status).toBe("SENT");
    });

    it("asks a person, who can send it again, when the worker died with the approved text", async () => {
        const step = await queued("CONNECT", { approval: true });
        await step.work();
        const held = await prisma.approvalRequest.findFirstOrThrow({ where: { teamId: step.teamId } });
        // What a worker leaves behind when it dies right after it took the approval.
        await prisma.approvalRequest.update({ where: { id: held.id }, data: { status: "EXECUTING" } });
        const { id } = await JobQueue.enqueue("SEQUENCE_ACTION", { ...step.payload, approvedMessageId: held.id }, { teamId: step.teamId });
        await step.work(id);

        expect(await step.tasks()).toEqual([]);
        // Nothing leaves the server for LinkedIn, so sending it again is safe.
        expect(await prisma.approvalRequest.findUniqueOrThrow({ where: { id: held.id } })).toMatchObject({ status: "NEEDS_ATTENTION", payload: { resendable: true, body: (held.payload as any).body } });
    });

    it("goes on to the connection request when the profile could not be opened", async () => {
        const step = await queued("VISIT");
        await step.work();

        expect((await step.nextJobs()).map((job) => (job.payload as any).action)).toEqual(["CONNECT"]);
        expect((await step.leadNow()).status).toBe("QUEUED");
    });

    it("fails loudly when the team has nobody to give the task to", async () => {
        const step = await queued("CONNECT", { owner: false });
        await expect(step.work()).rejects.toThrow("nobody");
        expect((await prisma.job.findUniqueOrThrow({ where: { id: step.id } })).status).toBe("dead_lettered");
    });
});
