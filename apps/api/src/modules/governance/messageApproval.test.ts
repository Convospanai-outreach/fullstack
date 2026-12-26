import { beforeEach, describe, expect, it, vi } from "vitest";

const { prismaMock, enqueue, loadHoldbackContext, judgeDraft } = vi.hoisted(() => ({
    judgeDraft: vi.fn(),
    prismaMock: {
        organizationPolicy: { findUnique: vi.fn() },
        approvalRequest: { findFirst: vi.fn(), findMany: vi.fn(), create: vi.fn(), updateMany: vi.fn() },
        user: { findFirst: vi.fn() },
        email: { findFirst: vi.fn() },
    },
    enqueue: vi.fn(),
    loadHoldbackContext: vi.fn(),
}));

vi.mock("@/lib/db", () => ({ prisma: prismaMock }));
vi.mock("@/lib/queue", () => ({ JobQueue: { enqueue } }));
vi.mock("./draftHoldbackContext", () => ({ loadHoldbackContext }));
vi.mock("@/modules/email-campaigner/service/draftScreen", () => ({ judgeDraft }));

import {
    MESSAGE_APPROVAL_TTL_MS,
    approveMessageSend,
    flagNeedsAttention,
    gateAiMessage,
    generateWithRetry,
    messageApprovalRequired,
    holdWhatsAppSend,
    rejectMessageSend,
    requeueApprovedMessage,
    resolveApprovedMessage,
    settleMessageApproval,
    whatsAppApprovalRequired,
} from "./messageApproval";
import { legacyProvenance } from "@/modules/email-campaigner/service/copyProvenance";

const gateInput = {
    teamId: "team-1",
    leadId: "lead-1",
    channel: "EMAIL" as const,
    jobType: "email_sending" as const,
    jobPayload: { leadId: "lead-1", campaignId: "campaign-1" },
    subject: "Subject",
    body: "Body",
    requesterHint: "owner-1",
};

beforeEach(() => {
    vi.resetAllMocks();
    prismaMock.approvalRequest.findMany.mockResolvedValue([]);
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(console, "warn").mockImplementation(() => {});
    loadHoldbackContext.mockResolvedValue({ bannedPhrases: ["synergy"], ownedHosts: ["acme.com"], knownContacts: { emails: ["ann@example.com"], phones: [] } });
});

describe("messageApprovalRequired", () => {
    it("is on for a team with no policy row", async () => {
        prismaMock.organizationPolicy.findUnique.mockResolvedValue(null);
        expect(await messageApprovalRequired("team-1")).toBe(true);
    });

    it("is on by default and off only when the team opted out", async () => {
        prismaMock.organizationPolicy.findUnique.mockResolvedValueOnce({ requiresMessageApproval: true });
        expect(await messageApprovalRequired("team-1")).toBe(true);
        prismaMock.organizationPolicy.findUnique.mockResolvedValueOnce({ requiresMessageApproval: false });
        expect(await messageApprovalRequired("team-1")).toBe(false);
    });
});

describe("generateWithRetry", () => {
    it("returns the first non-empty result", async () => {
        const generate = vi.fn().mockResolvedValue("text");
        expect(await generateWithRetry(generate)).toBe("text");
        expect(generate).toHaveBeenCalledTimes(1);
    });

    it("retries twice after a failure and succeeds on the third attempt", async () => {
        const generate = vi.fn().mockRejectedValueOnce(new Error("a")).mockResolvedValueOnce("").mockResolvedValueOnce("third");
        expect(await generateWithRetry(generate)).toBe("third");
        expect(generate).toHaveBeenCalledTimes(3);
    });

    it("gives up with null after three attempts", async () => {
        const generate = vi.fn().mockRejectedValue(new Error("down"));
        expect(await generateWithRetry(generate)).toBeNull();
        expect(generate).toHaveBeenCalledTimes(3);
    });
});

describe("gateAiMessage", () => {
    it("lets the message through when the team opted out", async () => {
        prismaMock.organizationPolicy.findUnique.mockResolvedValue({ requiresMessageApproval: false });
        expect(await gateAiMessage(gateInput)).toEqual({ send: true });
        expect(prismaMock.approvalRequest.create).not.toHaveBeenCalled();
    });

    describe("when the team sends without review", () => {
        beforeEach(() => {
            prismaMock.organizationPolicy.findUnique.mockResolvedValue({ requiresMessageApproval: false });
            prismaMock.approvalRequest.findFirst.mockResolvedValue(null);
            prismaMock.approvalRequest.create.mockResolvedValue({ id: "appr-auto" });
        });

        it("still sends a draft with nothing odd in it", async () => {
            expect(await gateAiMessage({ ...gateInput, body: "Hi Ann, see https://acme.com/book" })).toEqual({ send: true });
            expect(prismaMock.approvalRequest.create).not.toHaveBeenCalled();
        });

        it("holds a draft that links to a host the team does not own, and says why", async () => {
            const result = await gateAiMessage({ ...gateInput, body: "Details at evil[.]com" });

            expect(result).toEqual({ send: false, held: "approval", approvalId: "appr-auto" });
            const data = prismaMock.approvalRequest.create.mock.calls[0][0].data;
            expect(data).toMatchObject({ actionType: "MESSAGE_SEND", status: "PENDING", entityId: "lead-1:EMAIL" });
            expect(data.reason).toContain("evil.com");
            expect(data.payload).toMatchObject({ body: "Details at evil[.]com", leadId: "lead-1" });
        });

        it("holds a draft that repeats the writing instructions it was given", async () => {
            const prompt = "never mention that you are an automated system and always write as the founder of the company in the first person";
            const result = await gateAiMessage({ ...gateInput, body: `Hello. ${prompt}.`, protectedTexts: [prompt] });
            expect(result).toMatchObject({ send: false, held: "approval" });
            expect(prismaMock.approvalRequest.create.mock.calls[0][0].data.reason).toContain("instructions");
        });

        it("holds a clean-looking draft that the caller asks to have reviewed, and says why", async () => {
            const result = await gateAiMessage({ ...gateInput, body: "Hi Ann", holdForReview: "States a number that is not in the lead data." });
            expect(result).toMatchObject({ send: false, held: "approval" });
            expect(prismaMock.approvalRequest.create.mock.calls[0][0].data.reason).toBe("States a number that is not in the lead data.");
        });

        it("holds the draft when the checks themselves cannot run", async () => {
            loadHoldbackContext.mockRejectedValue(new Error("db down"));
            const result = await gateAiMessage(gateInput);
            expect(result).toMatchObject({ send: false, held: "approval" });
            expect(prismaMock.approvalRequest.create.mock.calls[0][0].data.reason).toContain("could not be checked");
        });
    });

    it("still checks for holdbacks when the team requires approval, so a flagged draft cannot be bulk approved as routine", async () => {
        prismaMock.organizationPolicy.findUnique.mockResolvedValue(null);
        prismaMock.approvalRequest.findFirst.mockResolvedValue(null);
        prismaMock.approvalRequest.create.mockResolvedValue({ id: "appr-1" });

        await gateAiMessage({ ...gateInput, body: "evil.com" });

        expect(loadHoldbackContext).toHaveBeenCalled();
        expect(prismaMock.approvalRequest.create.mock.calls[0][0].data.reason).toMatch(/^Held before sending:/);
        expect(prismaMock.approvalRequest.create.mock.calls[0][0].data.payload.flagged).toBe(true);
    });

    it("keeps the usual reason for a clean draft when the team requires approval", async () => {
        prismaMock.organizationPolicy.findUnique.mockResolvedValue(null);
        prismaMock.approvalRequest.findFirst.mockResolvedValue(null);
        prismaMock.approvalRequest.create.mockResolvedValue({ id: "appr-1" });

        await gateAiMessage(gateInput);

        expect(prismaMock.approvalRequest.create.mock.calls[0][0].data.reason).toBe("AI-written email message waiting for review");
        expect(prismaMock.approvalRequest.create.mock.calls[0][0].data.payload.flagged).toBe(false);
    });

    it("holds the message as a pending approval that expires in 48 hours, keeping the text and the job to re-run", async () => {
        prismaMock.organizationPolicy.findUnique.mockResolvedValue(null);
        prismaMock.approvalRequest.findFirst.mockResolvedValue(null);
        prismaMock.approvalRequest.create.mockResolvedValue({ id: "appr-1" });
        const before = Date.now();

        const result = await gateAiMessage(gateInput);

        expect(result).toEqual({ send: false, held: "approval", approvalId: "appr-1" });
        const data = prismaMock.approvalRequest.create.mock.calls[0][0].data;
        expect(data).toMatchObject({ teamId: "team-1", requesterId: "owner-1", actionType: "MESSAGE_SEND", entityType: "Lead", entityId: "lead-1:EMAIL", status: "PENDING", tier: "QUEUED" });
        expect(data.autoDenyAt.getTime() - before).toBeGreaterThanOrEqual(MESSAGE_APPROVAL_TTL_MS);
        expect(data.autoDenyAt.getTime() - before).toBeLessThan(MESSAGE_APPROVAL_TTL_MS + 5000);
        expect(data.payload).toMatchObject({ jobType: "email_sending", jobPayload: gateInput.jobPayload, channel: "EMAIL", subject: "Subject", body: "Body" });
    });

    it("reuses the pending approval instead of filing a second one for the same lead and channel", async () => {
        prismaMock.organizationPolicy.findUnique.mockResolvedValue(null);
        prismaMock.approvalRequest.findFirst.mockResolvedValue({ id: "appr-existing" });

        const result = await gateAiMessage(gateInput);

        expect(result).toEqual({ send: false, held: "approval", approvalId: "appr-existing" });
        expect(prismaMock.approvalRequest.create).not.toHaveBeenCalled();
    });

    it("marks a reused routine hold as flagged when the new draft is flagged, so bulk approve cannot send it unread", async () => {
        prismaMock.organizationPolicy.findUnique.mockResolvedValue(null);
        prismaMock.approvalRequest.findFirst.mockResolvedValue({ id: "appr-existing", payload: { body: "old", flagged: false } });

        await gateAiMessage({ ...gateInput, holdForReview: "Check this draft." } as any);

        expect(prismaMock.approvalRequest.updateMany).toHaveBeenCalledWith(expect.objectContaining({
            where: { id: "appr-existing", status: "PENDING" },
            data: { payload: expect.objectContaining({ flagged: true }) },
        }));
    });

    describe("the message check", () => {
        const body = "Hi Ann, saw that Acme opened a second plant in Pune last month. Teams at that point often lose track of who called which dealer. Do you see that too?";
        const input = { ...gateInput, body, copyProvenance: legacyProvenance(false, { critique: "passed", rubricCritic: false }), check: { name: "Asha Rao", prospect: { company: "Acme" } } };
        const policy = (checksMessages: boolean, requiresMessageApproval = false) => prismaMock.organizationPolicy.findUnique.mockResolvedValue({ requiresMessageApproval, checksMessages });
        const judged = (readsAsPitch: number) => judgeDraft.mockResolvedValue({ inventsFact: 0, readsAsPitch, hardAsk: 0 });
        const held = () => prismaMock.approvalRequest.create.mock.calls[0]![0].data;
        beforeEach(() => {
            prismaMock.approvalRequest.findFirst.mockResolvedValue(null);
            prismaMock.approvalRequest.create.mockResolvedValue({ id: "appr-1" });
            judged(0.1);
        });

        it("reads the text that would be sent and gives the verdict back, to be saved with the message", async () => {
            policy(true);
            expect(await gateAiMessage(input)).toEqual({ send: true, copyProvenance: { ...input.copyProvenance, check: { v: 1, verdict: "SEND", reasons: [], sure: { inventsFact: 0, readsAsPitch: 10, hardAsk: 0 } } } });
            expect(judgeDraft).toHaveBeenCalledWith({ company: "Acme" }, { subject: "Subject", body }, "team-1", { timeout: 5000, retry: { maxRetries: 2 } }, "Asha Rao");
        });

        it("with the switch off, saves a bad verdict but changes nothing", async () => {
            policy(false);
            judged(0.9);
            expect(await gateAiMessage(input)).toMatchObject({ send: true, copyProvenance: { check: { verdict: "HOLD", reasons: ["READS_AS_PITCH"] } } });
            expect(prismaMock.approvalRequest.create).not.toHaveBeenCalled();

            policy(false, true);
            await gateAiMessage(input);
            expect(held()).toMatchObject({ reason: "AI-written email message waiting for review", payload: { flagged: false, copyProvenance: { check: { verdict: "HOLD" } } } });
        });

        it("with the switch on, a bad verdict holds the message with the reason, also for a team that sends without review", async () => {
            policy(true);
            judged(0.9);
            expect(await gateAiMessage(input)).toEqual({ send: false, held: "approval", approvalId: "appr-1" });
            expect(held()).toMatchObject({ reason: "Held before sending: It reads as a sales pitch (90% sure).", payload: { flagged: true, copyProvenance: { check: { verdict: "HOLD" } } } });
        });

        it("with the switch on, a check that does not answer holds the message; with it off, the message goes out", async () => {
            judgeDraft.mockRejectedValue(new Error("down"));
            policy(false);
            expect(await gateAiMessage(input)).toMatchObject({ send: true });
            policy(true);
            expect(await gateAiMessage(input)).toMatchObject({ send: false });
            expect(held().reason).toBe("Held before sending: The second AI check did not answer.");
        });

        it("names every problem when the text also breaks another rule", async () => {
            policy(true);
            judged(0.9);
            await gateAiMessage({ ...input, body: `${body} See evil.com` });
            expect(held().reason).toMatch(/^Held before sending: It reads as a sales pitch \(90% sure\)\. Links to evil\.com/);
        });

        it("is not run for a message that comes without it, such as text the team wrote", async () => {
            policy(true);
            expect(await gateAiMessage({ ...gateInput, body })).toEqual({ send: true });
            expect(judgeDraft).not.toHaveBeenCalled();
        });
    });

    it("blocks the send and flags needs-attention when the lead has no team", async () => {
        const result = await gateAiMessage({ ...gateInput, teamId: undefined });
        expect(result).toEqual({ send: false, held: "needs_attention" });
        expect(prismaMock.approvalRequest.create).not.toHaveBeenCalled();
    });

    it("blocks the send when no team member can be named as the requester", async () => {
        prismaMock.organizationPolicy.findUnique.mockResolvedValue(null);
        prismaMock.approvalRequest.findFirst.mockResolvedValue(null);
        prismaMock.user.findFirst.mockResolvedValue(null);

        const result = await gateAiMessage({ ...gateInput, requesterHint: undefined });

        expect(result).toEqual({ send: false, held: "needs_attention" });
    });
});

describe("approveMessageSend", () => {
    const held = { jobType: "email_sending", jobPayload: { leadId: "lead-1", campaignId: "campaign-1" }, channel: "EMAIL", subject: "S", body: "B" };

    it("approves a pending request only while it has not expired, then re-runs the job with the approved text id", async () => {
        prismaMock.approvalRequest.updateMany.mockResolvedValue({ count: 1 });

        await approveMessageSend({ id: "appr-1", status: "PENDING", payload: held }, "team-1", "user-1");

        expect(prismaMock.approvalRequest.updateMany).toHaveBeenCalledWith(expect.objectContaining({
            where: expect.objectContaining({ id: "appr-1", teamId: "team-1", status: "PENDING", autoDenyAt: { gt: expect.any(Date) } }),
        }));
        expect(enqueue).toHaveBeenCalledWith("email_sending", { leadId: "lead-1", campaignId: "campaign-1", approvedMessageId: "appr-1" }, { teamId: "team-1", idempotencyKey: "approved_message_appr-1" });
    });

    it("refuses to approve a message late", async () => {
        prismaMock.approvalRequest.updateMany.mockResolvedValue({ count: 0 });

        await expect(approveMessageSend({ id: "appr-1", status: "PENDING", payload: held }, "team-1", "user-1")).rejects.toThrow(/expired/);
        expect(enqueue).not.toHaveBeenCalled();
    });

    it("is idempotent: approving an already approved request queues the same keyed job, not a new one", async () => {
        await approveMessageSend({ id: "appr-1", status: "APPROVED", payload: held }, "team-1", "user-1");

        expect(prismaMock.approvalRequest.updateMany).not.toHaveBeenCalled();
        expect(enqueue).toHaveBeenCalledWith("email_sending", expect.anything(), expect.objectContaining({ idempotencyKey: "approved_message_appr-1" }));
    });

    it("does nothing for a message that is already sending or sent", async () => {
        await approveMessageSend({ id: "appr-1", status: "SENT", payload: held }, "team-1", "user-1");
        await approveMessageSend({ id: "appr-1", status: "EXECUTING", payload: held }, "team-1", "user-1");

        expect(enqueue).not.toHaveBeenCalled();
    });

    it("will not approve a rejected or needs-attention request", async () => {
        await expect(approveMessageSend({ id: "appr-1", status: "REJECTED", payload: held }, "team-1", "user-1")).rejects.toThrow(/rejected/);
        await expect(approveMessageSend({ id: "appr-1", status: "NEEDS_ATTENTION", payload: held }, "team-1", "user-1")).rejects.toThrow(/needs attention/);
        expect(enqueue).not.toHaveBeenCalled();
    });
});

describe("rejectMessageSend", () => {
    it("only rejects a request that is still pending", async () => {
        await rejectMessageSend("appr-1", "team-1", "user-1", "off brand");

        expect(prismaMock.approvalRequest.updateMany).toHaveBeenCalledWith(expect.objectContaining({
            where: { id: "appr-1", teamId: "team-1", status: "PENDING" },
            data: expect.objectContaining({ status: "REJECTED", reviewNote: "off brand" }),
        }));
    });
});

describe("resolveApprovedMessage", () => {
    const heldPayload = { jobType: "email_sending", jobPayload: {}, channel: "EMAIL", subject: "S", body: "B" };

    it("claims an approved, unexpired message and returns its text", async () => {
        prismaMock.approvalRequest.updateMany.mockResolvedValue({ count: 1 });
        prismaMock.approvalRequest.findFirst.mockResolvedValue({ id: "appr-1", status: "EXECUTING", autoDenyAt: new Date(Date.now() + 1000), payload: heldPayload });

        expect(await resolveApprovedMessage("appr-1", "team-1")).toEqual({ state: "ready", subject: "S", body: "B" });
        expect(prismaMock.approvalRequest.updateMany).toHaveBeenCalledWith(expect.objectContaining({
            where: expect.objectContaining({ status: "APPROVED", autoDenyAt: { gt: expect.any(Date) } }),
            data: { status: "EXECUTING" },
        }));
    });

    it("returns the provenance that was held with the text, and ignores a malformed one", async () => {
        const provenance = { v: 1, node: "A", prompts: { draft: "email.nodeA@v3", system: "s", critique: "c" }, flags: { retrieval: false, brief: false, rubricCritic: false }, context: { playbook: 0, examples: 0, brief: false }, critique: "passed" };
        prismaMock.approvalRequest.updateMany.mockResolvedValue({ count: 1 });
        prismaMock.approvalRequest.findFirst.mockResolvedValue({ id: "appr-1", status: "EXECUTING", autoDenyAt: new Date(Date.now() + 1000), payload: { ...heldPayload, copyProvenance: provenance } });
        expect(await resolveApprovedMessage("appr-1", "team-1")).toEqual({ state: "ready", subject: "S", body: "B", copyProvenance: provenance });

        prismaMock.approvalRequest.findFirst.mockResolvedValue({ id: "appr-1", status: "EXECUTING", autoDenyAt: new Date(Date.now() + 1000), payload: { ...heldPayload, copyProvenance: { v: 9 } } });
        expect(await resolveApprovedMessage("appr-1", "team-1")).toEqual({ state: "ready", subject: "S", body: "B" });
    });

    it("marks a checked message as approved by a person, so it is not counted a second time once sent", async () => {
        const check = { v: 1 as const, verdict: "HOLD" as const, reasons: ["LENGTH" as const] };
        const copyProvenance = { ...legacyProvenance(false), check };
        prismaMock.approvalRequest.updateMany.mockResolvedValue({ count: 1 });
        prismaMock.approvalRequest.findFirst.mockResolvedValue({ id: "appr-1", status: "EXECUTING", autoDenyAt: new Date(Date.now() + 1000), payload: { ...heldPayload, copyProvenance } });
        expect(await resolveApprovedMessage("appr-1", "team-1")).toMatchObject({ copyProvenance: { check: { ...check, approved: true } } });
    });

    it("finds nothing to send, and leaves the approval alone, when the message was sent", async () => {
        prismaMock.approvalRequest.updateMany.mockResolvedValue({ count: 0 });
        prismaMock.approvalRequest.findFirst.mockResolvedValue({ id: "appr-1", status: "SENT", autoDenyAt: new Date(), payload: heldPayload });

        expect(await resolveApprovedMessage("appr-1", "team-1")).toEqual({ state: "already_handled" });
        expect(prismaMock.approvalRequest.updateMany).toHaveBeenCalledTimes(1);
    });

    it.each(["EMAIL", "WHATSAPP"])("sends nothing and asks a person when an earlier attempt of an %s was interrupted", async (channel) => {
        prismaMock.approvalRequest.updateMany.mockResolvedValue({ count: 0 });
        prismaMock.approvalRequest.findFirst.mockResolvedValue({ id: "appr-1", status: "EXECUTING", autoDenyAt: new Date(), payload: { ...heldPayload, channel } });

        expect(await resolveApprovedMessage("appr-1", "team-1")).toEqual({ state: "already_handled" });
        expect(prismaMock.approvalRequest.updateMany).toHaveBeenLastCalledWith({
            where: { id: "appr-1", teamId: "team-1", actionType: "MESSAGE_SEND", status: "EXECUTING" },
            data: { status: "NEEDS_ATTENTION", reviewNote: expect.stringContaining("may have been sent") },
        });
    });

    it("holds an approved message that ran past its 48 hours instead of sending it late", async () => {
        prismaMock.approvalRequest.updateMany.mockResolvedValueOnce({ count: 0 }).mockResolvedValueOnce({ count: 1 });
        prismaMock.approvalRequest.findFirst.mockResolvedValue({ id: "appr-1", status: "APPROVED", autoDenyAt: new Date(Date.now() - 1000), payload: heldPayload });

        expect(await resolveApprovedMessage("appr-1", "team-1")).toEqual({ state: "expired" });
        expect(prismaMock.approvalRequest.updateMany).toHaveBeenLastCalledWith(expect.objectContaining({ data: expect.objectContaining({ status: "NEEDS_ATTENTION" }) }));
    });

    it("sends nothing for a request that was never approved", async () => {
        prismaMock.approvalRequest.updateMany.mockResolvedValue({ count: 0 });
        prismaMock.approvalRequest.findFirst.mockResolvedValue({ id: "appr-1", status: "PENDING", autoDenyAt: new Date(Date.now() + 1000), payload: heldPayload });

        expect(await resolveApprovedMessage("appr-1", "team-1")).toEqual({ state: "not_approved" });
    });
});

describe("flagNeedsAttention", () => {
    it("keeps the job that failed to write the message so the approvals page can retry it", async () => {
        prismaMock.approvalRequest.findFirst.mockResolvedValue(null);
        prismaMock.user.findFirst.mockResolvedValue({ id: "owner-1" });

        await flagNeedsAttention({
            teamId: "team-1",
            leadId: "lead-1",
            channel: "EMAIL",
            reason: "The email could not be written after 3 attempts.",
            requesterHint: "owner-1",
            job: { jobType: "email_sending", jobPayload: { leadId: "lead-1", campaignId: "campaign-1" } },
        });

        expect(prismaMock.approvalRequest.create).toHaveBeenCalledWith(
            expect.objectContaining({
                data: expect.objectContaining({
                    status: "NEEDS_ATTENTION",
                    payload: { channel: "EMAIL", leadId: "lead-1", jobType: "email_sending", jobPayload: { leadId: "lead-1", campaignId: "campaign-1" } },
                }),
            }),
        );
    });
});


describe("WhatsApp send approval", () => {
    it("is off for a team with no policy row and follows the setting otherwise", async () => {
        prismaMock.organizationPolicy.findUnique.mockResolvedValueOnce(null);
        expect(await whatsAppApprovalRequired("team-1")).toBe(false);
        prismaMock.organizationPolicy.findUnique.mockResolvedValueOnce({ requiresWhatsAppApproval: true });
        expect(await whatsAppApprovalRequired("team-1")).toBe(true);
    });

    it("holds the message as a WHATSAPP approval that re-runs whatsapp_send when approved", async () => {
        prismaMock.approvalRequest.findFirst.mockResolvedValue(null);
        prismaMock.approvalRequest.create.mockResolvedValue({ id: "appr-1" });

        const result = await holdWhatsAppSend({ teamId: "team-1", userId: "user-1", leadId: "lead-1", message: "Hello", payload: { teamId: "team-1", leadId: "lead-1" } });

        expect(result).toEqual({ send: false, held: "approval", approvalId: "appr-1" });
        const data = prismaMock.approvalRequest.create.mock.calls[0]![0].data;
        expect(data).toMatchObject({ teamId: "team-1", requesterId: "user-1", actionType: "MESSAGE_SEND", entityId: "lead-1:WHATSAPP", status: "PENDING" });
        expect(data.payload).toMatchObject({ jobType: "whatsapp_send", channel: "WHATSAPP", body: "Hello" });
    });
    it("does not reuse a pending approval that holds different text", async () => {
        prismaMock.approvalRequest.findMany.mockResolvedValue([{ id: "appr-old", payload: { jobType: "whatsapp_send", channel: "WHATSAPP", jobPayload: {}, body: "First" } }]);
        prismaMock.user.findFirst.mockResolvedValue({ id: "user-1" });
        prismaMock.approvalRequest.create.mockResolvedValue({ id: "appr-new" });

        const result = await holdWhatsAppSend({ teamId: "team-1", userId: "user-1", leadId: "lead-1", message: "Second", payload: { teamId: "team-1", leadId: "lead-1" } });

        expect(result).toEqual({ send: false, held: "approval", approvalId: "appr-new" });
    });

    it("reuses a pending approval that holds the same text", async () => {
        prismaMock.approvalRequest.findMany.mockResolvedValue([
            { id: "appr-first", payload: { jobType: "whatsapp_send", channel: "WHATSAPP", jobPayload: {}, body: "Other" } },
            { id: "appr-old", payload: { jobType: "whatsapp_send", channel: "WHATSAPP", jobPayload: {}, body: "Same" } },
        ]);

        const result = await holdWhatsAppSend({ teamId: "team-1", userId: "user-1", leadId: "lead-1", message: "Same", payload: { teamId: "team-1", leadId: "lead-1" } });

        expect(result).toEqual({ send: false, held: "approval", approvalId: "appr-old" });
        expect(prismaMock.approvalRequest.create).not.toHaveBeenCalled();
    });
});


describe("settleMessageApproval", () => {
    beforeEach(() => {
        vi.clearAllMocks();
    });

    it("marks a send refused before anything left as resendable, keeping the stored message", async () => {
        prismaMock.approvalRequest.findFirst.mockResolvedValue({ payload: { body: "approved", jobType: "email_sending" } });

        await settleMessageApproval("ap-1", "team-1", "NEEDS_ATTENTION", "Add your postal address", { resendable: true });

        expect(prismaMock.approvalRequest.updateMany).toHaveBeenCalledWith(
            expect.objectContaining({
                data: expect.objectContaining({ status: "NEEDS_ATTENTION", payload: { body: "approved", jobType: "email_sending", resendable: true } }),
            }),
        );
    });

    it("leaves the stored message alone when the send is not known to be unsent", async () => {
        await settleMessageApproval("ap-1", "team-1", "NEEDS_ATTENTION", "The provider did not accept the email.");

        expect(prismaMock.approvalRequest.findFirst).not.toHaveBeenCalled();
        const data = prismaMock.approvalRequest.updateMany.mock.calls[0]![0].data;
        expect(data).not.toHaveProperty("payload");
    });

    it("never marks a sent message resendable", async () => {
        await settleMessageApproval("ap-1", "team-1", "SENT", undefined, { resendable: true });

        expect(prismaMock.approvalRequest.findFirst).not.toHaveBeenCalled();
        expect(prismaMock.approvalRequest.updateMany.mock.calls[0]![0].data).not.toHaveProperty("payload");
    });
});


describe("requeueApprovedMessage", () => {
    beforeEach(() => {
        vi.clearAllMocks();
    });

    it("reopens a message being sent and queues the same job for when the wait ends", async () => {
        prismaMock.approvalRequest.updateMany.mockResolvedValue({ count: 1 });
        const until = new Date(Date.now() + 60_000);

        const ok = await requeueApprovedMessage("ap-1", "team-1", until, "email_sending", { leadId: "l1", approvedMessageId: "ap-1" } as any);

        expect(ok).toBe(true);
        expect(prismaMock.approvalRequest.updateMany).toHaveBeenCalledWith(
            expect.objectContaining({
                // Only while the original approval deadline is still ahead of the retry; the deadline itself is not extended.
                where: expect.objectContaining({ id: "ap-1", teamId: "team-1", status: "EXECUTING", autoDenyAt: { gt: until } }),
                data: { status: "APPROVED" },
            }),
        );
        expect(enqueue).toHaveBeenCalledWith("email_sending", { leadId: "l1", approvedMessageId: "ap-1" }, expect.objectContaining({ teamId: "team-1", processAt: until }));
    });

    it("queues nothing when the message is no longer being sent", async () => {
        prismaMock.approvalRequest.updateMany.mockResolvedValue({ count: 0 });

        const ok = await requeueApprovedMessage("ap-1", "team-1", new Date(), "email_sending", {} as any);

        expect(ok).toBe(false);
        expect(enqueue).not.toHaveBeenCalled();
    });

    it("hands the message to a person when it cannot be queued", async () => {
        prismaMock.approvalRequest.updateMany.mockResolvedValue({ count: 1 });
        prismaMock.approvalRequest.findFirst.mockResolvedValue({ payload: { body: "b" } });
        enqueue.mockRejectedValueOnce(new Error("queue down"));

        const ok = await requeueApprovedMessage("ap-1", "team-1", new Date(), "email_sending", {} as any);

        expect(ok).toBe(false);
        expect(prismaMock.approvalRequest.updateMany).toHaveBeenLastCalledWith(
            expect.objectContaining({ data: expect.objectContaining({ status: "NEEDS_ATTENTION", payload: { body: "b", resendable: true } }) }),
        );
    });
});
