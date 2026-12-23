/**
 * A batch campaign from Start to the paid batch, against a real, migrated Postgres: which look-ups are still open, one
 * job per key and one row per request id are all SQL, which the mocked tests can't check. Same guard as
 * crm/deleteLeads.db.test.ts: it writes rows, so it runs only against a throwaway loopback database (CI's API job).
 */
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const { submitMessageBatch, isMessageBatchDone, readMessageBatchResults } = vi.hoisted(() => ({
    submitMessageBatch: vi.fn(), isMessageBatchDone: vi.fn(), readMessageBatchResults: vi.fn(),
}));
vi.mock("@/lib/aiService", () => ({
    aiService: { submitMessageBatch, isMessageBatchDone, readMessageBatchResults },
    extractJsonBlock: (text: string) => text,
}));
vi.mock("@/modules/crystal-knows/service/crystalService", () => ({ CrystalService: { getGuidanceForLead: vi.fn().mockResolvedValue("") } }));
vi.mock("@/modules/webhooks/service/webhookService", () => ({ webhookService: { dispatch: vi.fn().mockResolvedValue(undefined) } }));

const DISPOSABLE = ["/craftmyfunnel_api_ci", "/cmf_mcp_review"];
const target = (() => { try { return new URL(process.env["DATABASE_URL"] ?? ""); } catch { return null; } })();
const disposable = !!target && ["localhost", "127.0.0.1"].includes(target.hostname) && DISPOSABLE.includes(target.pathname);

const SUBMIT = "EMAIL_DRAFT_BATCH_SUBMIT";
const POLL = "EMAIL_DRAFT_BATCH_POLL";

describe.skipIf(!disposable)("a batch campaign with a real database", () => {
    let prisma: typeof import("@/lib/db")["prisma"];
    let JobQueue: typeof import("@/lib/queue")["JobQueue"];
    let executeCampaign: typeof import("../campaign-worker")["executeCampaign"];
    let handlers: typeof import("../emailDraftBatchHandlers");
    const teams: string[] = [];

    async function newTeam() {
        const teamId = `batch-db-${randomUUID()}`;
        await prisma.team.create({ data: { id: teamId, name: "Batch test" } });
        teams.push(teamId);
        const newCampaign = async () => (await prisma.campaign.create({ data: { teamId, name: "Campaign", draftGenerationMode: "BATCH" } })).id;
        const campaignId = await newCampaign();
        const lead = async (email: string | null, campaign = campaignId) => (await prisma.lead.create({ data: { teamId, campaignId: campaign, fullName: "Asha", email } })).id;
        const jobs = (type: string, status?: string) => prisma.job.findMany({ where: { teamId, type, ...(status ? { status } : {}) }, orderBy: { createdAt: "asc" } });
        /** The look-up of one lead ends: with an answer, or failed for good. */
        const lookUpEnds = async (leadId: string, status: "succeeded" | "dead_lettered") => {
            await prisma.job.updateMany({ where: { teamId, type: "lead_enrichment", payload: { path: ["leadId"], equals: leadId } }, data: { status } });
            if (status === "succeeded") await prisma.lead.update({ where: { id: leadId }, data: { isEnriched: true } });
        };
        /** The worker runs the one waiting job of a type, as its time comes. */
        const run = async (type: typeof SUBMIT | typeof POLL) => {
            const waiting = await jobs(type, "queued");
            expect(waiting).toHaveLength(1);
            const [job] = waiting;
            await prisma.job.update({ where: { id: job!.id }, data: { status: "running" } });
            vi.setSystemTime(Math.max(job!.processAt.getTime(), Date.now()));
            try {
                await (type === SUBMIT ? handlers.handleEmailDraftBatchSubmit : handlers.handleEmailDraftBatchPoll)(job!.payload as any);
                await prisma.job.update({ where: { id: job!.id }, data: { status: "succeeded" } });
            } catch (error) {
                await prisma.job.update({ where: { id: job!.id }, data: { status: "queued" } });
                throw error;
            }
        };
        const start = () => executeCampaign(campaignId, undefined, teamId);
        const written = async () => (await prisma.aiDraftBatchItem.findMany({ where: { batch: { teamId } }, orderBy: { batch: { createdAt: "asc" } }, select: { leadId: true } })).map((item) => item.leadId);
        return { teamId, campaignId, newCampaign, lead, jobs, lookUpEnds, run, start, written };
    }

    beforeAll(async () => {
        ({ prisma } = await import("@/lib/db"));
        ({ JobQueue } = await import("@/lib/queue"));
        ({ executeCampaign } = await import("../campaign-worker"));
        handlers = await import("../emailDraftBatchHandlers");
    }, 60_000);

    beforeEach(() => {
        vi.useFakeTimers({ toFake: ["Date"] });
        submitMessageBatch.mockReset().mockImplementation(async () => ({ providerBatchId: `msgbatch_${randomUUID()}`, model: "m" }));
        isMessageBatchDone.mockReset().mockResolvedValue(true);
        readMessageBatchResults.mockReset();
    });

    afterAll(async () => {
        vi.useRealTimers();
        if (!prisma) return;
        const where = { teamId: { in: teams } };
        await prisma.job.deleteMany({ where });
        await prisma.aiDraftBatchItem.deleteMany({ where: { batch: where } });
        await prisma.aiDraftBatch.deleteMany({ where });
        await prisma.lead.deleteMany({ where });
        await prisma.campaign.deleteMany({ where });
        await prisma.team.deleteMany({ where: { id: { in: teams } } });
    });

    it("writes to the leads it can, though one has no email and the look-up of another failed for good", async () => {
        const { lead, start, lookUpEnds, run, jobs, written } = await newTeam();
        const [good, noEmail, failed] = [await lead("a@example.com"), await lead(null), await lead("c@example.com")];
        await start();

        await lookUpEnds(good, "succeeded");
        await lookUpEnds(noEmail, "succeeded");
        await run(SUBMIT);
        // One look-up is still open: no batch yet, and the question is asked again later.
        expect(submitMessageBatch).not.toHaveBeenCalled();

        await lookUpEnds(failed, "dead_lettered");
        await run(SUBMIT);
        expect(await written()).toEqual([good]);
        expect(await jobs(SUBMIT, "queued")).toEqual([]);

        const [request] = submitMessageBatch.mock.calls[0]![0];
        readMessageBatchResults.mockResolvedValue([{ customId: request.customId, text: '{"subject":"Hi","body":"Hello"}', resultType: "succeeded" }]);
        await run(POLL);
        const [send, ...others] = await jobs("email_sending");
        expect(send!.payload).toMatchObject({ leadId: good, precomputedDraft: { subject: "Hi", body: "Hello" } });
        expect(others).toEqual([]);
    });

    it("pays once per lead when Start is pressed again, and writes to a lead added since", async () => {
        const { lead, start, lookUpEnds, run, written } = await newTeam();
        const first = await lead("a@example.com");
        await start();
        await start();
        await lookUpEnds(first, "succeeded");
        await run(SUBMIT);

        const added = await lead("b@example.com");
        await start();
        await lookUpEnds(added, "succeeded");
        await run(SUBMIT);
        expect(await written()).toEqual([first, added]);
        expect(submitMessageBatch.mock.calls.map(([requests]) => requests.length)).toEqual([1, 1]);
    });

    it("writes to a lead that was in the batch of another campaign before", async () => {
        const { teamId, lead, start, newCampaign, lookUpEnds, run, written } = await newTeam();
        const id = await lead("a@example.com");
        await start();
        await lookUpEnds(id, "succeeded");
        await run(SUBMIT);

        const next = await newCampaign();
        await prisma.lead.update({ where: { id }, data: { campaignId: next } });
        await executeCampaign(next, undefined, teamId);
        await lookUpEnds(id, "succeeded");
        await run(SUBMIT);
        expect(await written()).toEqual([id, id]);
    });

    it("still reads a paid batch when the job broke before it could plan that, and pays for no second one", async () => {
        const { lead, start, lookUpEnds, run, jobs } = await newTeam();
        const id = await lead("a@example.com");
        await start();
        await lookUpEnds(id, "succeeded");
        const enqueue = vi.spyOn(JobQueue, "enqueue").mockRejectedValueOnce(new Error("database is down"));
        await expect(run(SUBMIT)).rejects.toThrow("database is down");
        enqueue.mockRestore();

        await run(SUBMIT);
        expect(submitMessageBatch).toHaveBeenCalledOnce();
        expect(await jobs(POLL, "queued")).toHaveLength(1);
    });

    it.each([["before its first answer", 0], ["after it answered that the batch runs", 1]])("reads a paid batch on the next Start when its reader failed for good %s", async (_when, polls) => {
        const { teamId, lead, start, lookUpEnds, run, jobs } = await newTeam();
        const id = await lead("a@example.com");
        await start();
        await lookUpEnds(id, "succeeded");
        await run(SUBMIT);
        isMessageBatchDone.mockResolvedValue(false);
        for (let i = 0; i < polls; i++) await run(POLL);
        await prisma.job.updateMany({ where: { teamId, type: POLL, status: "queued" }, data: { status: "dead_lettered" } });

        await start();
        await run(SUBMIT);
        expect(await jobs(POLL, "queued")).toHaveLength(1);
        // One reader is enough.
        await start();
        await run(SUBMIT);
        expect(await jobs(POLL, "queued")).toHaveLength(1);
        expect(submitMessageBatch).toHaveBeenCalledOnce();
    });
});
