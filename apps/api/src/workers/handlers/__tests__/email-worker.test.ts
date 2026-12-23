import { describe, expect, it, vi, beforeEach } from "vitest";

vi.mock("@/lib/db", () => ({
    prisma: {
        lead: { findUnique: vi.fn() },
        campaign: { findUnique: vi.fn(), update: vi.fn() },
        activity: { create: vi.fn() },
        email: { findFirst: vi.fn() },
    },
}));

vi.mock("@/modules/email-campaigner", () => ({
    emailService: { sendEmail: vi.fn() },
}));

vi.mock("@/lib/aiService", () => ({
    aiService: { generateEmailDraft: vi.fn() },
}));

vi.mock("@/modules/email-campaigner/service/emailComposer", () => ({
    legacyCriticEnabled: vi.fn().mockReturnValue(false),
    reviewLegacyDraft: vi.fn(),
}));

vi.mock("@/modules/email-campaigner/service/messageCheck", async (importActual) => ({
    ...(await importActual<typeof import("@/modules/email-campaigner/service/messageCheck")>()),
    messageChecksOn: vi.fn().mockResolvedValue(false),
}));

const { getCampaignContext } = vi.hoisted(() => ({ getCampaignContext: vi.fn().mockResolvedValue("") }));
vi.mock("@/modules/knowledge/services/knowledgeOrchestrator", () => ({ KnowledgeOrchestrator: class { getCampaignContext = getCampaignContext; } }));

vi.mock("@/lib/logger", () => ({
    logger: { warn: vi.fn(), error: vi.fn(), info: vi.fn() },
    logWorker: vi.fn(),
}));

vi.mock("@/lib/crm/leadStageTransitions", () => ({
    advanceLeadAfterEmailSent: vi.fn(),
}));

vi.mock("@/modules/governance/messageApproval", async (importActual) => ({
    ...(await importActual<typeof import("@/modules/governance/messageApproval")>()),
    gateAiMessage: vi.fn(),
    flagNeedsAttention: vi.fn().mockResolvedValue(undefined),
    resolveApprovedMessage: vi.fn(),
    settleMessageApproval: vi.fn().mockResolvedValue(undefined),
    requeueApprovedMessage: vi.fn().mockResolvedValue(true),
}));

vi.mock("@/modules/governance/lawfulBasis", () => ({
    checkSendGate: vi.fn().mockResolvedValue({ allowed: true }),
    NO_LAWFUL_BASIS_REASON: "No consent or proven public source",
}));

import { checkSendGate } from "@/modules/governance/lawfulBasis";
import { prisma } from "@/lib/db";
import { emailService } from "@/modules/email-campaigner";
import { aiService } from "@/lib/aiService";
import { flagNeedsAttention, gateAiMessage, requeueApprovedMessage, resolveApprovedMessage, settleMessageApproval } from "@/modules/governance/messageApproval";
import { messageChecksOn } from "@/modules/email-campaigner/service/messageCheck";
import { legacyProvenance } from "@/modules/email-campaigner/service/copyProvenance";
import { legacyCriticEnabled, reviewLegacyDraft } from "@/modules/email-campaigner/service/emailComposer";
import { logger } from "@/lib/logger";
import { advanceLeadAfterEmailSent } from "@/lib/crm/leadStageTransitions";
import { handleEmailSend } from "../email-worker";

describe("email-worker", () => {
    beforeEach(() => {
        vi.clearAllMocks();
        (gateAiMessage as any).mockResolvedValue({ send: true });
        (messageChecksOn as any).mockResolvedValue(false);
        (flagNeedsAttention as any).mockResolvedValue(undefined);
        (settleMessageApproval as any).mockResolvedValue(undefined);
        (aiService.generateEmailDraft as any).mockResolvedValue({ subject: "Hi", body: "Body" });
        (emailService.sendEmail as any).mockResolvedValue({ providerId: "msg-1" });
        (prisma.campaign.update as any).mockResolvedValue({});
        (prisma.activity.create as any).mockResolvedValue({});
        (prisma.email.findFirst as any).mockResolvedValue(null);
    });

    it("throws when leadId or campaignId is missing", async () => {
        await expect(handleEmailSend({ leadId: "lead-1" } as any)).rejects.toThrow(
            "Missing leadId or campaignId in email job payload"
        );
    });

    it("refuses to email a lead that doesn't belong to the payload's teamId, even though the campaign matches", async () => {
        (prisma.lead.findUnique as any).mockResolvedValue({ id: "lead-1", teamId: "team-b", email: "a@b.com" });
        (prisma.campaign.findUnique as any).mockResolvedValue({ id: "campaign-1", teamId: "team-a" });

        await expect(
            handleEmailSend({ leadId: "lead-1", campaignId: "campaign-1", teamId: "team-a" } as any)
        ).rejects.toThrow("Lead lead-1 does not belong to team team-a");
        expect(emailService.sendEmail).not.toHaveBeenCalled();
    });

    it("refuses to email via a campaign that doesn't belong to the payload's teamId, even though the lead matches", async () => {
        (prisma.lead.findUnique as any).mockResolvedValue({ id: "lead-1", teamId: "team-a", email: "a@b.com" });
        (prisma.campaign.findUnique as any).mockResolvedValue({ id: "campaign-1", teamId: "team-b" });

        await expect(
            handleEmailSend({ leadId: "lead-1", campaignId: "campaign-1", teamId: "team-a" } as any)
        ).rejects.toThrow("Campaign campaign-1 does not belong to team team-a");
        expect(emailService.sendEmail).not.toHaveBeenCalled();
    });

    it("skips a lead the DPDP gate blocks before writing a draft, without marking the lead contacted", async () => {
        (checkSendGate as any).mockResolvedValue({ allowed: false, reason: "No consent or proven public source" });
        (prisma.lead.findUnique as any).mockResolvedValue({ id: "lead-1", teamId: "team-a", email: "a@b.com" });
        (prisma.campaign.findUnique as any).mockResolvedValue({ id: "campaign-1", teamId: "team-a", ownerId: "user-1" });

        const result = await handleEmailSend({ leadId: "lead-1", campaignId: "campaign-1", teamId: "team-a" } as any);

        expect(result).toMatchObject({ leadId: "lead-1", sent: false, skipped: "no_lawful_basis", reason: "No consent or proven public source" });
        expect(checkSendGate).toHaveBeenCalledWith({ leadId: "lead-1", teamId: "team-a", channel: "EMAIL" });
        expect(aiService.generateEmailDraft).not.toHaveBeenCalled();
        expect(emailService.sendEmail).not.toHaveBeenCalled();
        expect(prisma.campaign.update).not.toHaveBeenCalled();
    });

    it("sends the email when the lead and campaign both belong to the payload's teamId", async () => {
        (checkSendGate as any).mockResolvedValue({ allowed: true });
        (prisma.lead.findUnique as any).mockResolvedValue({ id: "lead-1", teamId: "team-a", email: "a@b.com" });
        (prisma.campaign.findUnique as any).mockResolvedValue({
            id: "campaign-1",
            teamId: "team-a",
            ownerId: "user-1",
        });

        const result = await handleEmailSend({
            leadId: "lead-1",
            campaignId: "campaign-1",
            teamId: "team-a",
        } as any);

        expect(emailService.sendEmail).toHaveBeenCalled();
        expect(result).toMatchObject({ leadId: "lead-1", sent: true });
    });

    it("keeps the lead's email address out of the activity row, the logs and the stored job result", async () => {
        (prisma.lead.findUnique as any).mockResolvedValue({ id: "lead-1", teamId: "team-a", email: "priya@example.com" });
        (prisma.campaign.findUnique as any).mockResolvedValue({ id: "campaign-1", teamId: "team-a", ownerId: "user-1" });

        const result = await handleEmailSend({ leadId: "lead-1", campaignId: "campaign-1", teamId: "team-a" } as any);

        const meta = (prisma.activity.create as any).mock.calls[0][0].data.meta;
        expect(meta).toEqual({ leadId: "lead-1", campaignId: "campaign-1", subject: "Hi", providerId: "msg-1" });
        expect(JSON.stringify((logger.info as any).mock.calls)).not.toContain("priya@example.com");
        expect(JSON.stringify((logger.info as any).mock.calls)).toContain("lead-1");
        expect(JSON.stringify(result)).not.toContain("priya@example.com");
    });

    it("keeps the lead's email address out of the failure log", async () => {
        (prisma.lead.findUnique as any).mockResolvedValue({ id: "lead-1", teamId: "team-a", email: "priya@example.com" });
        (prisma.campaign.findUnique as any).mockResolvedValue({ id: "campaign-1", teamId: "team-a" });
        (emailService.sendEmail as any).mockRejectedValue(new Error("provider down"));

        await expect(handleEmailSend({ leadId: "lead-1", campaignId: "campaign-1", teamId: "team-a" } as any)).rejects.toThrow("provider down");

        const logged = JSON.stringify((logger.error as any).mock.calls);
        expect(logged).not.toContain("priya@example.com");
        expect(logged).toContain("lead-1");
    });

    it("passes the campaign's linked ICP criteria into generateEmailDraft instead of null", async () => {
        (prisma.lead.findUnique as any).mockResolvedValue({ id: "lead-1", teamId: "team-a", email: "a@b.com" });
        (prisma.campaign.findUnique as any).mockResolvedValue({
            id: "campaign-1",
            teamId: "team-a",
            ownerId: "user-1",
            icp: { criteria: { personaHook: "loves automation" } },
        });

        await handleEmailSend({ leadId: "lead-1", campaignId: "campaign-1", teamId: "team-a" } as any);

        expect(aiService.generateEmailDraft).toHaveBeenCalledWith(
            expect.anything(),
            { personaHook: "loves automation" },
            "team-a",
            "",
            ""
        );
    });

    it("skips re-sending when an Email row already exists for this job's idempotency key (B-01 regression)", async () => {
        (prisma.lead.findUnique as any).mockResolvedValue({ id: "lead-1", teamId: "team-a", email: "a@b.com" });
        (prisma.campaign.findUnique as any).mockResolvedValue({ id: "campaign-1", teamId: "team-a" });
        (prisma.email.findFirst as any).mockResolvedValue({ id: "email-1", idempotencyKey: "job-1" });

        const result = await handleEmailSend(
            { leadId: "lead-1", campaignId: "campaign-1", teamId: "team-a" } as any,
            "job-1"
        );

        expect(prisma.email.findFirst).toHaveBeenCalledWith({ where: { idempotencyKey: "job-1" } });
        expect(emailService.sendEmail).not.toHaveBeenCalled();
        expect(result).toMatchObject({ sent: true, alreadySent: true });
    });

    it("passes the job id through to sendEmail as idempotencyKey", async () => {
        (prisma.lead.findUnique as any).mockResolvedValue({ id: "lead-1", teamId: "team-a", email: "a@b.com" });
        (prisma.campaign.findUnique as any).mockResolvedValue({ id: "campaign-1", teamId: "team-a" });

        await handleEmailSend({ leadId: "lead-1", campaignId: "campaign-1", teamId: "team-a" } as any, "job-1");

        expect(emailService.sendEmail).toHaveBeenCalledWith(
            "a@b.com",
            expect.any(String),
            expect.any(String),
            expect.objectContaining({ idempotencyKey: "job-1" })
        );
    });

    it("does not throw (and so does not trigger a retry that would re-send) when a post-send write fails (B-01 regression)", async () => {
        (prisma.lead.findUnique as any).mockResolvedValue({ id: "lead-1", teamId: "team-a", email: "a@b.com" });
        (prisma.campaign.findUnique as any).mockResolvedValue({ id: "campaign-1", teamId: "team-a" });
        (prisma.campaign.update as any).mockRejectedValue(new Error("db unavailable"));

        const result = await handleEmailSend(
            { leadId: "lead-1", campaignId: "campaign-1", teamId: "team-a" } as any,
            "job-1"
        );

        expect(emailService.sendEmail).toHaveBeenCalledTimes(1);
        expect(result).toMatchObject({ sent: true });
    });

    it("uses a precomputed draft (BATCH mode) instead of calling generateEmailDraft", async () => {
        (prisma.lead.findUnique as any).mockResolvedValue({ id: "lead-1", teamId: "team-a", email: "a@b.com" });
        (prisma.campaign.findUnique as any).mockResolvedValue({
            id: "campaign-1",
            teamId: "team-a",
            ownerId: "user-1",
        });

        const result = await handleEmailSend({
            leadId: "lead-1",
            campaignId: "campaign-1",
            teamId: "team-a",
            precomputedDraft: { subject: "Batch subject", body: "Batch body" },
        } as any);

        expect(aiService.generateEmailDraft).not.toHaveBeenCalled();
        expect(emailService.sendEmail).toHaveBeenCalledWith(
            "a@b.com",
            "Batch subject",
            "Batch body",
            expect.anything()
        );
        expect(result).toMatchObject({ leadId: "lead-1", sent: true });
    });

    describe("approval gate", () => {
        const job = { leadId: "lead-1", campaignId: "campaign-1", teamId: "team-a" } as any;

        beforeEach(() => {
            (prisma.lead.findUnique as any).mockResolvedValue({ id: "lead-1", teamId: "team-a", email: "a@b.com" });
            (prisma.campaign.findUnique as any).mockResolvedValue({ id: "campaign-1", teamId: "team-a", ownerId: "user-1" });
        });

        it("holds an AI-written email for approval instead of sending it", async () => {
            (gateAiMessage as any).mockResolvedValue({ send: false, held: "approval", approvalId: "appr-1" });

            const result = await handleEmailSend(job, "job-1");

            expect(result).toEqual({ leadId: "lead-1", campaignId: "campaign-1", sent: false, held: "approval" });
            expect(emailService.sendEmail).not.toHaveBeenCalled();
            expect(gateAiMessage).toHaveBeenCalledWith(expect.objectContaining({ channel: "EMAIL", jobType: "email_sending", subject: "Hi", body: "Body", requesterHint: "user-1" }));
        });

        it("holds a batch-precomputed draft too, since it is AI-written", async () => {
            (gateAiMessage as any).mockResolvedValue({ send: false, held: "approval", approvalId: "appr-1" });

            await handleEmailSend({ ...job, precomputedDraft: { subject: "Batch subject", body: "Batch body" } }, "job-1");

            expect(emailService.sendEmail).not.toHaveBeenCalled();
            expect(gateAiMessage).toHaveBeenCalledWith(expect.objectContaining({ subject: "Batch subject", body: "Batch body" }));
        });

        it("retries generation twice, then flags needs-attention and sends nothing", async () => {
            (aiService.generateEmailDraft as any).mockRejectedValue(new Error("model down"));
            vi.spyOn(console, "warn").mockImplementation(() => {});

            const result = await handleEmailSend(job, "job-1");

            expect(aiService.generateEmailDraft).toHaveBeenCalledTimes(3);
            expect(result).toMatchObject({ sent: false, held: "needs_attention" });
            expect(flagNeedsAttention).toHaveBeenCalledWith(expect.objectContaining({ channel: "EMAIL", leadId: "lead-1", teamId: "team-a" }));
            expect(emailService.sendEmail).not.toHaveBeenCalled();
        });

        it("sends the approved text as approved, with an idempotency key tied to the approval, and marks it sent", async () => {
            (resolveApprovedMessage as any).mockResolvedValue({ state: "ready", subject: "Approved subject", body: "Approved body" });

            const result = await handleEmailSend({ ...job, approvedMessageId: "appr-1" }, "job-2");

            expect(aiService.generateEmailDraft).not.toHaveBeenCalled();
            expect(gateAiMessage).not.toHaveBeenCalled();
            expect(emailService.sendEmail).toHaveBeenCalledWith("a@b.com", "Approved subject", "Approved body", expect.objectContaining({ idempotencyKey: "approved_message_appr-1" }));
            expect(settleMessageApproval).toHaveBeenCalledWith("appr-1", "team-a", "SENT", undefined);
            expect(result).toMatchObject({ sent: true });
        });

        it("records which prompt wrote a live draft, on the held message and on the sent email", async () => {
            await handleEmailSend(job, "job-3");
            const expected = expect.objectContaining({ node: "legacy", prompts: expect.objectContaining({ draft: "email.legacyDraft@v4" }) });
            expect(gateAiMessage).toHaveBeenCalledWith(expect.objectContaining({ copyProvenance: expected }));
            expect(emailService.sendEmail).toHaveBeenCalledWith("a@b.com", expect.anything(), expect.anything(), expect.objectContaining({ copyProvenance: expected }));
        });

        it("names the batch prompt for a precomputed draft", async () => {
            await handleEmailSend({ ...job, precomputedDraft: { subject: "S", body: "B" } }, "job-4");
            expect(emailService.sendEmail).toHaveBeenCalledWith("a@b.com", "S", "B", expect.objectContaining({ copyProvenance: expect.objectContaining({ prompts: expect.objectContaining({ draft: "email.legacyBatch@v4" }) }) }));
        });

        it("carries the provenance of an approved message through to the send", async () => {
            const copyProvenance = { v: 1, node: "legacy" };
            (resolveApprovedMessage as any).mockResolvedValue({ state: "ready", subject: "S", body: "B", copyProvenance });
            await handleEmailSend({ ...job, approvedMessageId: "appr-2" }, "job-5");
            expect(emailService.sendEmail).toHaveBeenCalledWith("a@b.com", "S", "B", expect.objectContaining({ copyProvenance }));
        });

        describe("legacy critic", () => {
            const reviewed = { draft: { subject: "Fixed subject", body: "Fixed body" }, critique: "corrected", rubricCritic: false };

            it("reviews a live draft when the switch is on, sends the reviewed text and records the critic", async () => {
                (legacyCriticEnabled as any).mockReturnValue(true);
                (reviewLegacyDraft as any).mockResolvedValue(reviewed);
                await handleEmailSend(job, "job-6");
                expect(reviewLegacyDraft).toHaveBeenCalledWith(expect.objectContaining({ id: "lead-1" }), null, expect.any(Object), "team-a", false, "", "");
                const provenance = expect.objectContaining({ critique: "corrected", prompts: expect.objectContaining({ critique: "email.critique@v4" }) });
                expect(gateAiMessage).toHaveBeenCalledWith(expect.objectContaining({ subject: "Fixed subject", body: "Fixed body", copyProvenance: provenance }));
                expect(emailService.sendEmail).toHaveBeenCalledWith("a@b.com", "Fixed subject", "Fixed body", expect.objectContaining({ copyProvenance: provenance }));
            });

            it("does nothing when the switch is off", async () => {
                (legacyCriticEnabled as any).mockReturnValue(false);
                await handleEmailSend(job, "job-7");
                expect(reviewLegacyDraft).not.toHaveBeenCalled();
            });

            it("leaves a batch draft as it was written, even with the switch on", async () => {
                (legacyCriticEnabled as any).mockReturnValue(true);
                await handleEmailSend({ ...job, precomputedDraft: { subject: "S", body: "B" } }, "job-8");
                expect(reviewLegacyDraft).not.toHaveBeenCalled();
                expect(emailService.sendEmail).toHaveBeenCalledWith("a@b.com", "S", "B", expect.anything());
            });
        });

        describe("message check", () => {
            const read = { draft: { subject: "Read subject", body: "Read body" }, critique: "passed", rubricCritic: false };
            const gated = () => (gateAiMessage as any).mock.calls[0][0];
            beforeEach(() => {
                (legacyCriticEnabled as any).mockReturnValue(false);
                (reviewLegacyDraft as any).mockResolvedValue(read);
                getCampaignContext.mockResolvedValue("- Acme (2026-12-01): 3 new plants");
                (prisma.lead.findUnique as any).mockResolvedValue({ id: "lead-1", teamId: "team-a", email: "a@b.com", jobTitle: "COO", company: "Acme" });
                (prisma.campaign.findUnique as any).mockResolvedValue({ id: "campaign-1", teamId: "team-a", icp: { criteria: { titles: ["COO"] } } });
            });

            it("gives the gate what we know about the lead and all the writer was given", async () => {
                await handleEmailSend(job, "job-1");
                expect((aiService.generateEmailDraft as any).mock.calls[0][3]).toBe("- Acme (2026-12-01): 3 new plants");
                expect(gated().check.prospect).toMatchObject({ title: "COO", company: "Acme", buyer_signals: "- Acme (2026-12-01): 3 new plants" });
                expect(JSON.stringify(gated().check.given)).toMatch(/COO.*3 new plants/);
            });

            it("tells the writer, the critic and the gate what the campaign is for", async () => {
                (messageChecksOn as any).mockResolvedValue(true);
                (prisma.campaign.findUnique as any).mockResolvedValue({ id: "campaign-1", teamId: "team-a", name: "Diwali offer", description: "Cut downtime by 30%" });
                await handleEmailSend(job, "job-1");
                const goal = "Diwali offer: Cut downtime by 30%";
                expect((aiService.generateEmailDraft as any).mock.calls[0][4]).toBe(goal);
                expect((reviewLegacyDraft as any).mock.calls[0][6]).toBe(goal);
                expect(gated().check.prospect).toMatchObject({ brief: goal });
                expect(JSON.stringify(gated().check.given)).toContain(goal);
            });

            it("gives the gate the lead's name, so it can be masked for a team that wants that", async () => {
                (prisma.lead.findUnique as any).mockResolvedValue({ id: "lead-1", teamId: "team-a", email: "a@b.com", fullName: "Asha Rao" });
                await handleEmailSend(job, "job-1");
                expect(gated().check.name).toBe("Asha Rao");
            });

            it("does not count buyer signals as given for a bulk draft, whose writer never saw them", async () => {
                await handleEmailSend({ ...job, precomputedDraft: { subject: "S", body: "B" } }, "job-1");
                expect(getCampaignContext).not.toHaveBeenCalled();
                expect(JSON.stringify(gated().check.given)).toContain("COO");
            });

            it("saves the verdict from the gate with the sent email", async () => {
                const copyProvenance = { ...legacyProvenance(false), check: { v: 1, verdict: "SEND", reasons: [] } };
                (gateAiMessage as any).mockResolvedValue({ send: true, copyProvenance });
                await handleEmailSend(job, "job-1");
                expect((emailService.sendEmail as any).mock.calls[0][3].copyProvenance).toBe(copyProvenance);
            });

            it.each([
                ["a live draft", {}],
                ["a bulk draft", { precomputedDraft: { subject: "S", body: "B" } }],
                ["a saved draft nobody read", { savedDraft: { subject: "S", body: "B", copyProvenance: legacyProvenance(false) } }],
            ])("with the team's switch on, the critic reads %s and its text is what goes out", async (_name, extra) => {
                (messageChecksOn as any).mockResolvedValue(true);
                await handleEmailSend({ ...job, ...extra }, "job-1");
                expect((reviewLegacyDraft as any).mock.calls[0].slice(3, 5)).toEqual(["team-a", true]);
                expect(gated()).toMatchObject({ subject: "Read subject", body: "Read body", copyProvenance: { critique: "passed" } });
                expect(emailService.sendEmail).toHaveBeenCalledWith("a@b.com", "Read subject", "Read body", expect.anything());
            });

            it("does not have a saved draft read twice, and keeps its verdict", async () => {
                (messageChecksOn as any).mockResolvedValue(true);
                const copyProvenance = { ...legacyProvenance(false, { critique: "passed", rubricCritic: false }), check: { v: 1, verdict: "SEND", reasons: [] } };
                await handleEmailSend({ ...job, savedDraft: { subject: "S", body: "B", copyProvenance } }, "job-1");
                expect(reviewLegacyDraft).not.toHaveBeenCalled();
                expect(gated()).toMatchObject({ body: "B", copyProvenance });
            });

            it("keeps the buyer signals with a draft that has to wait, for the critic and the check to read later", async () => {
                (emailService.sendEmail as any).mockResolvedValueOnce({ success: false, error: "POSTAL_ADDRESS_NOT_SET", preDispatch: true });
                const { deferPayload } = await handleEmailSend(job, "job-1") as any;
                expect(deferPayload.savedDraft.signals).toBe("- Acme (2026-12-01): 3 new plants");

                getCampaignContext.mockClear();
                (gateAiMessage as any).mockClear();
                (messageChecksOn as any).mockResolvedValue(true);
                await handleEmailSend(deferPayload, "job-2");
                expect(getCampaignContext).not.toHaveBeenCalled();
                expect((reviewLegacyDraft as any).mock.calls[0][5]).toBe("- Acme (2026-12-01): 3 new plants");
                expect(gated().check.prospect).toMatchObject({ buyer_signals: "- Acme (2026-12-01): 3 new plants" });
                expect(JSON.stringify(gated().check.given)).toMatch(/COO.*3 new plants/);
            });
        });

        it("sends nothing when the approval is expired or already handled", async () => {
            (resolveApprovedMessage as any).mockResolvedValue({ state: "expired" });

            const result = await handleEmailSend({ ...job, approvedMessageId: "appr-1" }, "job-2");

            expect(result).toEqual({ leadId: "lead-1", campaignId: "campaign-1", sent: false, skipped: "expired" });
            expect(emailService.sendEmail).not.toHaveBeenCalled();
        });

        it("hands an approved email back to a person when the team has no postal address yet", async () => {
            (resolveApprovedMessage as any).mockResolvedValue({ state: "ready", subject: "S", body: "B" });
            (emailService.sendEmail as any).mockResolvedValue({ success: false, error: "POSTAL_ADDRESS_NOT_SET", preDispatch: true });

            const result = await handleEmailSend({ ...job, approvedMessageId: "appr-1" }, "job-2");

            expect(result).toMatchObject({ sent: false, held: "postal_address_missing" });
            expect(settleMessageApproval).toHaveBeenCalledWith("appr-1", "team-a", "NEEDS_ATTENTION", expect.stringContaining("postal address"), { resendable: true });
        });

        it("defers a non-approved send while the team has no postal address", async () => {
            (emailService.sendEmail as any).mockResolvedValue({ success: false, error: "POSTAL_ADDRESS_NOT_SET" });

            // Another test leaves the critic switched on; clearAllMocks keeps return values.
            (legacyCriticEnabled as any).mockReturnValue(false);
            const result = await handleEmailSend({ ...job, precomputedDraft: undefined } as any, "job-2");

            expect(result).toEqual({ deferredSendingReason: "POSTAL_ADDRESS_NOT_SET", deferPayload: { ...job, savedDraft: expect.objectContaining({ subject: "Hi", body: "Body" }) } });
        });

        it("flags the approval needs-attention when the provider refuses the approved email", async () => {
            (resolveApprovedMessage as any).mockResolvedValue({ state: "ready", subject: "S", body: "B" });
            (emailService.sendEmail as any).mockResolvedValue({ success: false, error: "rejected" });

            await handleEmailSend({ ...job, approvedMessageId: "appr-1" }, "job-2");

            // No "Send again" (resendable) here, and the note must not claim that nothing was sent.
            expect(settleMessageApproval).toHaveBeenCalledWith("appr-1", "team-a", "NEEDS_ATTENTION", expect.stringContaining("may have been sent"));
        });
    });
    describe("a send the email service refuses", () => {
        beforeEach(() => {
            (prisma.lead.findUnique as any).mockResolvedValue({ id: "lead-1", teamId: "team-a", email: "a@b.com" });
            (prisma.campaign.findUnique as any).mockResolvedValue({ id: "campaign-1", teamId: "team-a" });
            // clearAllMocks keeps return values, and an earlier test switches the critic on.
            (legacyCriticEnabled as any).mockReturnValue(false);
        });
        const run = () => handleEmailSend({ leadId: "lead-1", campaignId: "campaign-1", teamId: "team-a" } as any, "job-1");
        const nothingRecordedAsSent = () => {
            expect(advanceLeadAfterEmailSent).not.toHaveBeenCalled();
            expect(prisma.campaign.update).not.toHaveBeenCalled();
            expect(prisma.activity.create).not.toHaveBeenCalled();
        };

        it("waits out a mailbox throttle, keeping the written email for the retry", async () => {
            const until = new Date(Date.now() + 180_000);
            (emailService.sendEmail as any).mockResolvedValue({ success: false, error: `Mailbox throttle active until ${until.toISOString()}.` });

            const result: any = await run();

            expect(result.deferredSendingReason).toBe("SEND_WAIT");
            expect(result.deferUntil.getTime()).toBeGreaterThanOrEqual(until.getTime());
            expect(result.deferPayload.savedDraft).toMatchObject({ subject: "Hi", body: "Body" });
            nothingRecordedAsSent();
        });

        it("sends a saved draft without writing it again", async () => {
            (emailService.sendEmail as any).mockResolvedValue({ success: true, providerId: "msg-1" });

            await handleEmailSend({ leadId: "lead-1", campaignId: "campaign-1", teamId: "team-a", savedDraft: { subject: "Saved", body: "Kept" } } as any, "job-1");

            expect(aiService.generateEmailDraft).not.toHaveBeenCalled();
            expect(emailService.sendEmail).toHaveBeenCalledWith("a@b.com", "Saved", "Kept", expect.anything());
        });

        it("asks a person, without retrying, when the provider may or may not have the message", async () => {
            (emailService.sendEmail as any).mockResolvedValue({ success: false, error: "GMAIL_SEND_TIMEOUT" });

            await expect(run()).resolves.toMatchObject({ sent: false, held: "needs_attention" });
            expect(flagNeedsAttention).toHaveBeenCalledWith(expect.objectContaining({ leadId: "lead-1", teamId: "team-a", channel: "EMAIL" }));
            nothingRecordedAsSent();
        });

        it("waits for the next day on the growth cap, keeping the written email", async () => {
            (emailService.sendEmail as any).mockResolvedValue({ success: false, error: "GROWTH_CAP" });
            const midnight = new Date();
            midnight.setHours(24, 0, 0, 0);

            const result: any = await run();

            expect(result.deferredSendingReason).toBe("GROWTH_CAP");
            expect(result.deferUntil.getTime()).toBeGreaterThanOrEqual(midnight.getTime());
            expect(result.deferPayload.savedDraft).toMatchObject({ subject: "Hi", body: "Body" });
            nothingRecordedAsSent();
        });

        it.each(["MAILBOX_REPUTATION_HOLD", "TEAM_SENDING_HOLD"])("hands an approved email back to a person on %s, since a retry would skip it", async (error) => {
            (resolveApprovedMessage as any).mockResolvedValue({ state: "ready", subject: "Hi", body: "Body" });
            (emailService.sendEmail as any).mockResolvedValue({ success: false, error, preDispatch: true });

            const result = await handleEmailSend({ leadId: "lead-1", campaignId: "campaign-1", teamId: "team-a", approvedMessageId: "ap-1" } as any, "job-1");

            expect(result).toMatchObject({ sent: false, held: "send_failed" });
            expect(result).not.toHaveProperty("deferredSendingReason");
            // Refused before anything left, so the person may send it again without a double-send risk.
            expect(settleMessageApproval).toHaveBeenCalledWith("ap-1", "team-a", "NEEDS_ATTENTION", expect.any(String), { resendable: true });
            nothingRecordedAsSent();
        });

        it("does not offer Send again when a hold came back after a provider may already have been tried", async () => {
            (resolveApprovedMessage as any).mockResolvedValue({ state: "ready", subject: "Hi", body: "Body" });
            // No preDispatch mark: an earlier provider attempt may have delivered before this fallback refused.
            (emailService.sendEmail as any).mockResolvedValue({ success: false, error: "GROWTH_CAP" });

            await handleEmailSend({ leadId: "lead-1", campaignId: "campaign-1", teamId: "team-a", approvedMessageId: "ap-1" } as any, "job-1");

            expect(settleMessageApproval).toHaveBeenCalledWith("ap-1", "team-a", "NEEDS_ATTENTION", expect.any(String));
            expect(settleMessageApproval).not.toHaveBeenCalledWith("ap-1", "team-a", "NEEDS_ATTENTION", expect.any(String), expect.anything());
        });

        it("puts a throttled approved email back on the queue for when the mailbox allows it, instead of stranding it", async () => {
            (resolveApprovedMessage as any).mockResolvedValue({ state: "ready", subject: "Hi", body: "Body" });
            (requeueApprovedMessage as any).mockResolvedValue(true);
            const until = new Date(Date.now() + 3 * 60_000);
            (emailService.sendEmail as any).mockResolvedValue({ success: false, error: `Mailbox throttle active until ${until.toISOString()}.`, preDispatch: true });

            const result = await handleEmailSend({ leadId: "lead-1", campaignId: "campaign-1", teamId: "team-a", approvedMessageId: "ap-1" } as any, "job-1");

            expect(requeueApprovedMessage).toHaveBeenCalledWith("ap-1", "team-a", expect.any(Date), "email_sending", expect.objectContaining({ approvedMessageId: "ap-1" }));
            expect(settleMessageApproval).not.toHaveBeenCalled();
            expect(result).toMatchObject({ sent: false });
            nothingRecordedAsSent();
        });

        it("says the email was not sent when the mailbox wait runs past the approval deadline", async () => {
            (resolveApprovedMessage as any).mockResolvedValue({ state: "ready", subject: "Hi", body: "Body" });
            (requeueApprovedMessage as any).mockResolvedValue(false);
            const reason = `Mailbox throttle active until ${new Date(Date.now() + 3 * 60_000).toISOString()}.`;
            (emailService.sendEmail as any).mockResolvedValue({ success: false, error: reason, preDispatch: true });

            await handleEmailSend({ leadId: "lead-1", campaignId: "campaign-1", teamId: "team-a", approvedMessageId: "ap-1" } as any, "job-1");

            expect(settleMessageApproval).toHaveBeenCalledWith("ap-1", "team-a", "NEEDS_ATTENTION", `The email was not sent (${reason}). Send it again when ready.`, { resendable: true });
        });

        it("requeues an approved email refused by the growth cap before sending, instead of stranding it", async () => {
            (resolveApprovedMessage as any).mockResolvedValue({ state: "ready", subject: "Hi", body: "Body" });
            (requeueApprovedMessage as any).mockResolvedValue(true);
            (emailService.sendEmail as any).mockResolvedValue({ success: false, error: "GROWTH_CAP", preDispatch: true });

            const result = await handleEmailSend({ leadId: "lead-1", campaignId: "campaign-1", teamId: "team-a", approvedMessageId: "ap-1" } as any, "job-1");

            expect(requeueApprovedMessage).toHaveBeenCalled();
            expect(result).toMatchObject({ held: "send_rescheduled" });
        });

        it("does not requeue a held (non-throttle) refusal: a hold must not loop forever", async () => {
            (resolveApprovedMessage as any).mockResolvedValue({ state: "ready", subject: "Hi", body: "Body" });
            (emailService.sendEmail as any).mockResolvedValue({ success: false, error: "TEAM_SENDING_HOLD", preDispatch: true });

            await handleEmailSend({ leadId: "lead-1", campaignId: "campaign-1", teamId: "team-a", approvedMessageId: "ap-1" } as any, "job-1");

            expect(requeueApprovedMessage).not.toHaveBeenCalled();
        });

        it("does not requeue an approved email whose refusal may have followed a provider attempt", async () => {
            (resolveApprovedMessage as any).mockResolvedValue({ state: "ready", subject: "Hi", body: "Body" });
            const until = new Date(Date.now() + 3 * 60_000);
            (emailService.sendEmail as any).mockResolvedValue({ success: false, error: `Mailbox throttle active until ${until.toISOString()}.` });

            await handleEmailSend({ leadId: "lead-1", campaignId: "campaign-1", teamId: "team-a", approvedMessageId: "ap-1" } as any, "job-1");

            expect(requeueApprovedMessage).not.toHaveBeenCalled();
            expect(settleMessageApproval).toHaveBeenCalledWith("ap-1", "team-a", "NEEDS_ATTENTION", expect.any(String));
        });

        it("skips a suppressed recipient without retrying", async () => {
            (emailService.sendEmail as any).mockResolvedValue({ success: false, error: "RECIPIENT_SUPPRESSED" });

            await expect(run()).resolves.toMatchObject({ sent: false, skipped: "RECIPIENT_SUPPRESSED" });
            nothingRecordedAsSent();
        });

        it("does not record a refused approved email as sent", async () => {
            (resolveApprovedMessage as any).mockResolvedValue({ state: "ready", subject: "Hi", body: "Body" });
            (emailService.sendEmail as any).mockResolvedValue({ success: false, error: "SMTP_SEND_FAILED" });

            await handleEmailSend({ leadId: "lead-1", campaignId: "campaign-1", teamId: "team-a", approvedMessageId: "ap-1" } as any, "job-1");

            expect(settleMessageApproval).toHaveBeenCalledWith("ap-1", "team-a", "NEEDS_ATTENTION", expect.any(String));
            nothingRecordedAsSent();
        });
    });
});
