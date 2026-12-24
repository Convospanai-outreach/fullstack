/**
 * A worker that dies while it sends an email, against a real, migrated Postgres: the queue, the worker,
 * the email service and the Resend library are real, Resend itself and the AI writer are stand-ins. Same guard as
 * crm/deleteLeads.db.test.ts: it writes rows, so it runs only against a throwaway loopback database (CI's API job).
 */
import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const generateEmailDraft = vi.hoisted(() => vi.fn());
vi.mock("@/lib/aiService", () => ({ aiService: { generateEmailDraft, askAI: vi.fn() } }));
vi.mock("@/modules/knowledge/services/knowledgeOrchestrator", () => ({ KnowledgeOrchestrator: class { getCampaignContext = async () => ""; } }));
vi.mock("@/lib/security/credentialVault", () => ({ decryptCredential: async () => "re_test", encryptCredential: vi.fn() }));

const DISPOSABLE = ["/craftmyfunnel_api_ci", "/cmf_mcp_review"];
const target = (() => { try { return new URL(process.env["DATABASE_URL"] ?? ""); } catch { return null; } })();
const disposable = !!target && ["localhost", "127.0.0.1"].includes(target.hostname) && DISPOSABLE.includes(target.pathname);

const HOUR = 3_600_000;

describe.skipIf(!disposable)("a worker that dies while it sends an email", () => {
    let prisma: typeof import("@/lib/db")["prisma"];
    let JobQueue: typeof import("@/lib/queue")["JobQueue"];
    let worker: typeof import("../job-processor")["worker"];
    let approveMessageSend: typeof import("@/modules/governance/messageApproval")["approveMessageSend"];
    const teams: string[] = [];
    const userId = `crash-db-${randomUUID()}`;
    const delivered: string[] = [];
    let onAccepted: (() => Promise<unknown>) | null = null;

    beforeAll(async () => {
        ({ prisma } = await import("@/lib/db"));
        ({ JobQueue } = await import("@/lib/queue"));
        ({ worker } = await import("../job-processor"));
        ({ approveMessageSend } = await import("@/modules/governance/messageApproval"));
        await prisma.user.create({ data: { id: userId, email: `${userId}@example.com`, name: "Asha" } });
    }, 60_000);

    beforeEach(() => {
        delivered.length = 0;
        onAccepted = null;
        let drafts = 0;
        // The writer never writes the same email twice, so Resend cannot recognise a second one.
        generateEmailDraft.mockReset().mockImplementation(async () => ({ subject: `A question, version ${++drafts}`, body: `<p>Is version ${drafts} of interest to your team?</p>` }));
        vi.stubEnv("NEXTAUTH_SECRET", "secret");
        vi.stubEnv("NEXT_PUBLIC_APP_URL", "https://app.test");
        vi.stubGlobal("fetch", async (_url: string, init: { body: string }) => {
            delivered.push(JSON.parse(init.body).subject);
            await onAccepted?.();
            return new Response(JSON.stringify({ id: `message-${randomUUID()}` }), { status: 200 });
        });
        for (const method of ["log", "warn", "error"] as const) vi.spyOn(console, method).mockImplementation(() => {});
    });
    afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

    afterAll(async () => {
        if (!prisma) return;
        const where = { teamId: { in: teams } };
        await prisma.job.deleteMany({ where: { OR: teams.map((id) => ({ payload: { path: ["teamId"], equals: id } })) } });
        await prisma.approvalRequest.deleteMany({ where });
        await prisma.email.deleteMany({ where: { campaign: where } });
        await prisma.lead.deleteMany({ where });
        await prisma.campaignVariant.deleteMany({ where: { campaign: where } });
        await prisma.campaign.deleteMany({ where });
        await prisma.connectedMailbox.deleteMany({ where });
        await prisma.organizationPolicy.deleteMany({ where: { organizationId: { in: teams } } });
        await prisma.team.deleteMany({ where: { id: { in: teams } } });
        await prisma.user.deleteMany({ where: { id: userId } });
        await prisma.$disconnect();
    });

    const connectMailbox = (teamId: string) => prisma.connectedMailbox.create({ data: { teamId, provider: "RESEND", status: "CONNECTED", email: `${teamId}@team.test`, encryptedAccessToken: {}, minDelaySeconds: 0 } });

    /** A team with one queued email of this kind: sent without approval, or one that a person just approved. */
    async function queued(type: "email_sending" | "SEQUENCE_ACTION", approved = false) {
        const teamId = `crash-db-${randomUUID()}`;
        await prisma.team.create({ data: { id: teamId, name: "Crash test", mailingAddress: "1 Road" } });
        teams.push(teamId);
        await prisma.organizationPolicy.create({ data: { organizationId: teamId, requiresMessageApproval: false } });
        await connectMailbox(teamId);
        const campaign = await prisma.campaign.create({ data: { teamId, name: "Campaign", ownerId: userId } });
        const variant = await prisma.campaignVariant.create({ data: { campaignId: campaign.id, subject: "A question", body: "<p>Is this of interest?</p>" } });
        const lead = await prisma.lead.create({ data: { teamId, campaignId: campaign.id, email: `lead@${teamId}.test`, fullName: "Ravi" } });
        const payload = type === "email_sending"
            ? { teamId, leadId: lead.id, campaignId: campaign.id }
            : { teamId, leadId: lead.id, action: "EMAIL", variantId: variant.id };
        const approve = async () => {
            const held = await prisma.approvalRequest.create({ data: {
                teamId, requesterId: userId, actionType: "MESSAGE_SEND", entityType: "Lead", entityId: `${lead.id}:EMAIL`, status: "PENDING",
                autoDenyAt: new Date(Date.now() + HOUR), payload: { jobType: type, jobPayload: payload, channel: "EMAIL", subject: "Approved", body: "<p>Approved text</p>" },
            } });
            await approveMessageSend(held, teamId, userId);
            return prisma.job.findFirstOrThrow({ where: { idempotencyKey: `approved_message_${held.id}` } });
        };
        const { id } = approved ? await approve() : await JobQueue.enqueue(type, payload, { teamId });
        const mail = {
            id, teamId, payload,
            job: () => prisma.job.findUniqueOrThrow({ where: { id } }),
            emails: () => prisma.email.count({ where: { leadId: lead.id } }),
            notices: () => prisma.approvalRequest.findMany({ where: { teamId } }),
            /** Takes this job, as dequeue does, and works on it. */
            work: async () => {
                const { version } = await prisma.job.update({ where: { id }, data: { status: "running", startedAt: new Date(), attempts: { increment: 1 }, version: { increment: 1 } } });
                return worker.performJob({ jobId: id, version: version! });
            },
            /** The worker dies after Resend took the email and before it said so. */
            dieWhileSending: async () => {
                await new Promise<void>((died) => {
                    onAccepted = () => { died(); return new Promise(() => {}); };
                    void mail.work();
                });
                onAccepted = null;
                await mail.recover();
            },
            /** The watchdog finds the job still running long after its worker went away. */
            recover: async () => {
                await prisma.job.update({ where: { id }, data: { status: "running", startedAt: new Date(Date.now() - HOUR) } });
                await JobQueue.resetStaleJobs();
            },
        };
        return mail;
    }

    describe.each(["email_sending", "SEQUENCE_ACTION"] as const)("%s", (type) => {
        it("does not send again when it died before the answer came, and asks a person", async () => {
            const mail = await queued(type);
            await mail.dieWhileSending();
            await mail.work();

            expect(delivered).toHaveLength(1);
            expect((await mail.job()).status).toBe("succeeded");
            const notices = await mail.notices();
            expect(notices).toEqual([expect.objectContaining({ status: "NEEDS_ATTENTION", reason: expect.stringContaining("may have been sent") })]);
            // "Try again" queues this payload: it must be able to send.
            expect((notices[0]!.payload as any).jobPayload).toEqual(mail.payload);
        });

        it("tells the person even when the lead has an older notice", async () => {
            const mail = await queued(type);
            await prisma.approvalRequest.create({ data: { teamId: mail.teamId, requesterId: userId, actionType: "MESSAGE_SEND", entityType: "Lead", entityId: `${mail.payload.leadId}:EMAIL`, status: "NEEDS_ATTENTION", reason: "An older one" } });
            await mail.dieWhileSending();
            await mail.work();

            expect((await mail.notices()).map((notice) => notice.reason)).toEqual(expect.arrayContaining(["An older one", expect.stringContaining("may have been sent")]));
        });

        it("tries again, without sending, when the notice could not be saved", async () => {
            const mail = await queued(type);
            // With no owner and no team member there is nobody to put on the notice.
            const setOwner = (ownerId: string | null) => prisma.campaign.updateMany({ where: { teamId: mail.teamId }, data: { ownerId } });
            await setOwner(null);
            await mail.dieWhileSending();
            await expect(mail.work()).rejects.toThrow("may have been sent");
            expect((await mail.job()).status).toBe("queued");

            await setOwner(userId);
            await mail.work();

            expect(await mail.notices()).toHaveLength(1);
            expect(delivered).toHaveLength(1);
        });

        it("does not send again when the sent email could not be saved", async () => {
            const mail = await queued(type);
            // The email row points at the mailbox, so it cannot be saved once that is gone.
            onAccepted = () => prisma.connectedMailbox.deleteMany({ where: { teamId: mail.teamId } });
            await expect(mail.work()).rejects.toThrow();
            onAccepted = null;
            await connectMailbox(mail.teamId);

            await mail.work();

            expect(delivered).toHaveLength(1);
            expect(await mail.notices()).toHaveLength(1);
        });

        it("does not send again, or ask anybody, when it died after the email was saved", async () => {
            const mail = await queued(type);
            await mail.work();

            await mail.recover();
            await mail.work();

            expect(delivered).toHaveLength(1);
            expect(await mail.emails()).toBe(1);
            expect(await mail.notices()).toEqual([]);
        });

        it("still sends after a wait for the mailbox", async () => {
            const mail = await queued(type);
            const box = (data: { minDelaySeconds: number; lastSentAt: Date | null }) => prisma.connectedMailbox.updateMany({ where: { teamId: mail.teamId }, data });
            await box({ minDelaySeconds: 600, lastSentAt: new Date() });
            await mail.work();
            expect(delivered).toEqual([]);
            expect((await mail.job()).error).toBe("SEND_WAIT");

            await box({ minDelaySeconds: 0, lastSentAt: null });
            await mail.work();

            expect(delivered).toHaveLength(1);
            expect(await mail.notices()).toEqual([]);
        });
    });

    describe.each(["email_sending", "SEQUENCE_ACTION"] as const)("%s that a person approved", (type) => {
        it("does not send again when it died before the answer came, and asks a person", async () => {
            const mail = await queued(type, true);
            await mail.dieWhileSending();
            await mail.work();

            expect(delivered).toEqual(["Approved"]);
            expect((await mail.job()).status).toBe("succeeded");
            const notices = await mail.notices();
            expect(notices).toEqual([expect.objectContaining({ status: "NEEDS_ATTENTION", reviewNote: expect.stringContaining("may have been sent") })]);
            // The email may be out, so the approvals page must not offer "Send again".
            expect(notices[0]!.payload).not.toHaveProperty("resendable");
        });

        it("marks the approval as sent when it died after the email was saved", async () => {
            const mail = await queued(type, true);
            await mail.work();
            await prisma.approvalRequest.updateMany({ where: { teamId: mail.teamId }, data: { status: "EXECUTING" } });

            await mail.recover();
            await mail.work();

            expect(delivered).toEqual(["Approved"]);
            expect((await mail.notices()).map((notice) => notice.status)).toEqual(["SENT"]);
        });
    });

    it("keeps the approval as sent when the worker was only slow", async () => {
        const mail = await queued("email_sending", true);
        let answer = () => {};
        const sending = new Promise<void>((started) => {
            onAccepted = () => { started(); return new Promise<void>((resolve) => { answer = resolve; }); };
        });
        const slow = mail.work().catch((error: Error) => error.name);
        await sending;
        await mail.recover();
        await mail.work();

        answer();

        expect(await slow).toBe("JobClaimLostError");
        expect(delivered).toHaveLength(1);
        expect((await mail.notices()).map((notice) => notice.status)).toEqual(["SENT"]);
    });

    it("sends nothing from a slow worker whose job was given to another one", async () => {
        const mail = await queued("email_sending");
        let write = (_draft: { subject: string; body: string }) => {};
        const writing = new Promise<void>((started) => {
            generateEmailDraft.mockImplementationOnce(() => { started(); return new Promise((resolve) => { write = resolve; }); });
        });
        const slow = mail.work().catch((error: Error) => error.name);
        await writing;
        await mail.recover();
        await mail.work();

        write({ subject: "Too late", body: "<p>Is this of interest to your team?</p>" });

        expect(await slow).toBe("JobClaimLostError");
        expect(delivered).toHaveLength(1);
    });
});
