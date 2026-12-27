import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/linkedin/puppeteerRunner", () => ({
    runLinkedInAction: vi.fn().mockResolvedValue({ ok: true }),
}));

vi.mock("@/lib/db", () => ({
    prisma: {
        lead: {
            findUnique: vi.fn(),
            updateMany: vi.fn().mockResolvedValue({ count: 1 }),
        },
        message: { create: vi.fn().mockResolvedValue({}), findMany: vi.fn().mockResolvedValue([]) },
        campaignVariant: {
            findFirst: vi.fn().mockResolvedValue(null),
            update: vi.fn().mockResolvedValue({}),
        },
    },
}));

vi.mock("@/lib/sequenceService", () => ({
    SequenceService: { scheduleNextStep: vi.fn().mockResolvedValue(undefined) },
}));

vi.mock("@/lib/aiService", () => ({
    aiService: { generateConnectionMessage: vi.fn(), askAI: vi.fn() },
}));

vi.mock("@/modules/email-campaigner/service/emailComposer", () => ({
    composeNodeA: vi.fn(),
    buildNodeASystemPrompt: vi.fn(() => "node a system prompt"),
}));

vi.mock("@/modules/email-campaigner/service/linkedinCritic", () => ({
    linkedinCriticEnabled: vi.fn().mockReturnValue(false),
    reviewLinkedinDraft: vi.fn(),
}));

vi.mock("@/modules/email-campaigner/service/messageCheck", async (importActual) => ({
    ...(await importActual<typeof import("@/modules/email-campaigner/service/messageCheck")>()),
    messageChecksOn: vi.fn().mockResolvedValue(false),
}));

vi.mock("@/modules/email-campaigner", () => ({
    emailService: { sendEmail: vi.fn() },
}));

vi.mock("@/modules/governance/messageApproval", async (importActual) => ({
    ...(await importActual<typeof import("@/modules/governance/messageApproval")>()),
    gateAiMessage: vi.fn(),
    flagNeedsAttention: vi.fn().mockResolvedValue(undefined),
    resolveApprovedMessage: vi.fn(),
    settleMessageApproval: vi.fn().mockResolvedValue(undefined),
}));

import { linkedinCriticEnabled, reviewLinkedinDraft } from "@/modules/email-campaigner/service/linkedinCritic";
import { messageChecksOn } from "@/modules/email-campaigner/service/messageCheck";
import { handleSequenceAction } from "../sequenceHandlers";
import { SequenceService } from "@/lib/sequenceService";
import { composeNodeA } from "@/modules/email-campaigner/service/emailComposer";
import { flagNeedsAttention, gateAiMessage, resolveApprovedMessage, settleMessageApproval } from "@/modules/governance/messageApproval";
import { runLinkedInAction } from "@/linkedin/puppeteerRunner";
import { prisma } from "@/lib/db";
import { aiService } from "@/lib/aiService";
import { emailService } from "@/modules/email-campaigner";

beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(gateAiMessage).mockResolvedValue({ send: true });
    vi.mocked(messageChecksOn).mockResolvedValue(false);
    vi.mocked(flagNeedsAttention).mockResolvedValue(undefined);
    vi.mocked(settleMessageApproval).mockResolvedValue(undefined);
});

describe("handleSequenceAction VISIT", () => {
    it("calls runLinkedInAction with action/profileUrl, not type/url", async () => {
        await handleSequenceAction({
            leadId: "lead-1",
            url: "https://linkedin.com/in/test-profile",
            action: "VISIT",
        });

        expect(runLinkedInAction).toHaveBeenCalledWith({
            action: "scrape",
            profileUrl: "https://linkedin.com/in/test-profile",
        });
    });

    it("rejects a VISIT for a lead belonging to another team", async () => {
        vi.mocked(prisma.lead.findUnique).mockResolvedValueOnce({
            campaign: { teamId: "other-team" },
        } as any);

        await expect(handleSequenceAction({
            leadId: "lead-foreign",
            url: "https://linkedin.com/in/foreign",
            action: "VISIT",
            teamId: "team-1",
        })).rejects.toThrow(/does not belong to team/);

        expect(runLinkedInAction).not.toHaveBeenCalled();
    });

    it("rejects a VISIT for a campaign-less lead belonging to another team (OPEN-231)", async () => {
        vi.mocked(prisma.lead.findUnique).mockResolvedValueOnce({
            teamId: "other-team",
            campaign: null,
        } as any);

        await expect(handleSequenceAction({
            leadId: "lead-foreign-no-campaign",
            url: "https://linkedin.com/in/foreign",
            action: "VISIT",
            teamId: "team-1",
        })).rejects.toThrow(/does not belong to team/);

        expect(runLinkedInAction).not.toHaveBeenCalled();
    });
});

describe("handleSequenceAction CONNECT", () => {
    it("rejects a CONNECT for a lead belonging to another team", async () => {
        vi.mocked(prisma.lead.findUnique).mockResolvedValueOnce({
            enrichedData: null,
            campaign: { teamId: "other-team" },
        } as any);

        await expect(handleSequenceAction({
            leadId: "lead-foreign",
            url: "https://linkedin.com/in/foreign",
            action: "CONNECT",
            teamId: "team-1",
        })).rejects.toThrow(/does not belong to team/);

        expect(aiService.generateConnectionMessage).not.toHaveBeenCalled();
        expect(runLinkedInAction).not.toHaveBeenCalled();
    });

    it("rejects a CONNECT for a campaign-less lead belonging to another team (OPEN-231)", async () => {
        vi.mocked(prisma.lead.findUnique).mockResolvedValueOnce({
            enrichedData: null,
            teamId: "other-team",
            campaign: null,
        } as any);

        await expect(handleSequenceAction({
            leadId: "lead-foreign-no-campaign",
            url: "https://linkedin.com/in/foreign",
            action: "CONNECT",
            teamId: "team-1",
        })).rejects.toThrow(/does not belong to team/);

        expect(aiService.generateConnectionMessage).not.toHaveBeenCalled();
        expect(runLinkedInAction).not.toHaveBeenCalled();
        expect(prisma.lead.updateMany).not.toHaveBeenCalled();
    });
});

// A step can wait hours or days in the queue (connect after 1h, message after 24h), so the lead is checked at send time.
describe("handleSequenceAction do-not-contact", () => {
    const optedOut = ["DNC", "do_not_contact", "OPT_OUT", "UNSUBSCRIBED"];

    it.each(optedOut.flatMap((status) => ["CONNECT", "MESSAGE"].map((action) => [action, status])))(
        "sends no LinkedIn %s to a lead who became %s while the step was queued",
        async (action, status) => {
            vi.mocked(prisma.lead.findUnique).mockResolvedValueOnce({
                enrichedData: null, teamId: "team-1", status, campaign: { teamId: "team-1", ownerId: "owner-1" },
            } as any);

            const result = await handleSequenceAction({ leadId: "lead-1", url: "https://linkedin.com/in/x", action, teamId: "team-1" });

            expect(result).toEqual({ ok: false, skipped: "do_not_contact" });
            expect(runLinkedInAction).not.toHaveBeenCalled();
            expect(aiService.generateConnectionMessage).not.toHaveBeenCalled();
            expect(prisma.lead.updateMany).not.toHaveBeenCalled();
            expect(SequenceService.scheduleNextStep).not.toHaveBeenCalled();
        }
    );

    it("still sends a LinkedIn connect to a lead whose email BOUNCED (social ignores email delivery states)", async () => {
        vi.mocked(prisma.lead.findUnique).mockResolvedValueOnce({
            enrichedData: null, teamId: "team-1", status: "BOUNCED", campaign: { teamId: "team-1", ownerId: "owner-1" },
        } as any);
        vi.mocked(aiService.generateConnectionMessage).mockResolvedValueOnce("Hi there" as any);

        await handleSequenceAction({ leadId: "lead-1", url: "https://linkedin.com/in/x", action: "CONNECT", teamId: "team-1" });

        expect(runLinkedInAction).toHaveBeenCalled();
    });

    // The first read passes; the person opts out while the message is being written; the second read catches it.
    it.each(["CONNECT", "MESSAGE"])("sends no LinkedIn %s when the lead opts out while the message is being written", async (action) => {
        const lead = { enrichedData: null, teamId: "team-1", campaign: { teamId: "team-1", ownerId: "owner-1" } };
        vi.mocked(prisma.lead.findUnique)
            .mockResolvedValueOnce({ ...lead, status: "NEW" } as any)
            .mockResolvedValueOnce({ status: "DNC" } as any);
        // Queue only what this action consumes, so nothing leaks into the next test.
        if (action === "CONNECT") vi.mocked(aiService.generateConnectionMessage).mockResolvedValueOnce("Hi there" as any);
        else vi.mocked(aiService.askAI).mockResolvedValueOnce("Following up" as any);

        const result = await handleSequenceAction({ leadId: "lead-1", url: "https://linkedin.com/in/x", action, teamId: "team-1" });

        expect(result).toEqual({ ok: false, skipped: "do_not_contact" });
        expect(gateAiMessage).toHaveBeenCalled();
        expect(runLinkedInAction).not.toHaveBeenCalled();
        expect(prisma.lead.updateMany).not.toHaveBeenCalled();
        expect(SequenceService.scheduleNextStep).not.toHaveBeenCalled();
    });

    it("hands a claimed approval back to a person when the lead opts out before the approved message is sent", async () => {
        vi.mocked(prisma.lead.findUnique)
            .mockResolvedValueOnce({ enrichedData: null, teamId: "team-1", status: "NEW", campaign: { teamId: "team-1", ownerId: "owner-1" } } as any)
            .mockResolvedValueOnce({ status: "OPT_OUT" } as any);
        vi.mocked(resolveApprovedMessage).mockResolvedValueOnce({ state: "ready", body: "Approved text" } as any);

        const result = await handleSequenceAction({ leadId: "lead-1", url: "https://linkedin.com/in/x", action: "CONNECT", teamId: "team-1", approvedMessageId: "approval-1" });

        expect(result).toEqual({ ok: false, skipped: "do_not_contact" });
        expect(runLinkedInAction).not.toHaveBeenCalled();
        expect(settleMessageApproval).toHaveBeenCalledWith("approval-1", "team-1", "NEEDS_ATTENTION", expect.stringContaining("opted out"));
    });

    it("never writes the step name over an opted-out or advanced status (the check is in the write itself)", async () => {
        vi.mocked(prisma.lead.findUnique).mockResolvedValueOnce({
            id: "lead-own", email: "own@example.com", campaignId: "campaign-1", fullName: "Own Lead",
            campaign: { id: "campaign-1", teamId: "team-1", team: {}, aiConfig: {} },
        } as any);
        vi.mocked(composeNodeA).mockResolvedValueOnce({ subject: "s", body: "b" } as any);
        vi.mocked(emailService.sendEmail).mockResolvedValueOnce({ ok: true } as any);

        await handleSequenceAction({ leadId: "lead-own", action: "EMAIL", teamId: "team-1" });

        const call = vi.mocked(prisma.lead.updateMany).mock.calls[0]![0] as any;
        expect(call.data).toEqual({ status: "EMAIL" });
        expect(call.where).toMatchObject({ id: "lead-own", teamId: "team-1" });
        const excluded = call.where.NOT.flatMap((c: any) => c.status.in).map((s: string) => s.toLowerCase());
        expect(excluded).toEqual(expect.arrayContaining(["dnc", "do_not_contact", "opt_out", "unsubscribed", "bounced", "stopped", "engaged", "replied", "qualified", "meeting_scheduled", "won", "lost", "converted", "follow_up_needed", "multi_channel_engaged", "multi_channel_contacted"]));
        expect(call.where.NOT.every((c: any) => c.status.mode === "insensitive")).toBe(true);
    });
});

describe("handleSequenceAction EMAIL", () => {
    it("rejects an EMAIL for a lead belonging to another team", async () => {
        vi.mocked(prisma.lead.findUnique).mockResolvedValueOnce({
            id: "lead-foreign",
            email: "foreign@example.com",
            campaign: { teamId: "other-team", team: {} },
        } as any);

        await expect(handleSequenceAction({
            leadId: "lead-foreign",
            action: "EMAIL",
            teamId: "team-1",
        })).rejects.toThrow(/does not belong to team/);

        expect(emailService.sendEmail).not.toHaveBeenCalled();
    });

    it("allows an EMAIL for a lead belonging to the caller's own team", async () => {
        vi.mocked(prisma.lead.findUnique).mockResolvedValueOnce({
            id: "lead-own",
            email: "own@example.com",
            campaignId: "campaign-1",
            fullName: "Own Lead",
            campaign: { id: "campaign-1", teamId: "team-1", team: {}, aiConfig: {} },
        } as any);
        vi.mocked(composeNodeA).mockResolvedValueOnce({ subject: "Drafted subject", body: "Drafted body" } as any);
        vi.mocked(emailService.sendEmail).mockResolvedValueOnce({ ok: true } as any);

        const result = await handleSequenceAction({
            leadId: "lead-own",
            action: "EMAIL",
            teamId: "team-1",
        });

        expect(emailService.sendEmail).toHaveBeenCalledWith(
            "own@example.com",
            expect.any(String),
            expect.any(String),
            expect.objectContaining({ teamId: "team-1", campaignId: "campaign-1", leadId: "lead-own" })
        );
        expect(result).toEqual({ ok: true });
        expect(prisma.lead.updateMany).toHaveBeenCalledWith({
            where: expect.objectContaining({ id: "lead-own", teamId: "team-1" }),
            data: { status: "EMAIL" },
        });
    });

    it("sends the selected A/B variant's own subject/body instead of composeNodeA's draft, and increments its sentCount", async () => {
        vi.mocked(prisma.lead.findUnique).mockResolvedValueOnce({
            id: "lead-own",
            email: "own@example.com",
            campaignId: "campaign-1",
            fullName: "Own Lead",
            campaign: { id: "campaign-1", teamId: "team-1", team: {}, aiConfig: {} },
        } as any);
        vi.mocked(prisma.campaignVariant.findFirst).mockResolvedValueOnce({
            id: "variant-1",
            campaignId: "campaign-1",
            subject: "Variant subject",
            body: "Variant body",
        } as any);
        vi.mocked(emailService.sendEmail).mockResolvedValueOnce({ ok: true } as any);

        const result = await handleSequenceAction({
            leadId: "lead-own",
            action: "EMAIL",
            teamId: "team-1",
            variantId: "variant-1",
        });

        expect(emailService.sendEmail).toHaveBeenCalledWith(
            "own@example.com",
            "Variant subject",
            "Variant body",
            expect.objectContaining({ teamId: "team-1", campaignId: "campaign-1", leadId: "lead-own" })
        );
        expect(prisma.campaignVariant.update).toHaveBeenCalledWith({
            where: { id: "variant-1" },
            data: { sentCount: { increment: 1 } },
        });
        expect(result).toEqual({ ok: true });
    });
});

describe("handleSequenceAction approval gate", () => {
    const ownLead = {
        id: "lead-own",
        email: "own@example.com",
        campaignId: "campaign-1",
        fullName: "Own Lead",
        teamId: "team-1",
        enrichedData: null,
        campaign: { id: "campaign-1", teamId: "team-1", ownerId: "owner-1", team: {}, aiConfig: {} },
    };
    const linkedInLead = { enrichedData: null, teamId: "team-1", campaign: { teamId: "team-1", ownerId: "owner-1" } };
    const linkedInPayload = { leadId: "lead-1", url: "https://linkedin.com/in/x", teamId: "team-1" };

    it("holds an AI-written email for approval instead of sending it", async () => {
        vi.mocked(prisma.lead.findUnique).mockResolvedValueOnce(ownLead as any);
        vi.mocked(composeNodeA).mockResolvedValueOnce({ subject: "Drafted subject", body: "Drafted body" } as any);
        vi.mocked(gateAiMessage).mockResolvedValueOnce({ send: false, held: "approval", approvalId: "appr-1" });

        const result = await handleSequenceAction({ leadId: "lead-own", action: "EMAIL", teamId: "team-1" });

        expect(result).toEqual({ ok: false, held: "approval" });
        expect(emailService.sendEmail).not.toHaveBeenCalled();
        expect(SequenceService.scheduleNextStep).not.toHaveBeenCalled();
        expect(gateAiMessage).toHaveBeenCalledWith(expect.objectContaining({ channel: "EMAIL", leadId: "lead-own", subject: "Drafted subject", body: "Drafted body" }));
    });

    it("retries generation twice, then flags needs-attention and sends no stand-in email", async () => {
        vi.mocked(prisma.lead.findUnique).mockResolvedValueOnce(ownLead as any);
        vi.mocked(composeNodeA).mockRejectedValue(new Error("model down"));
        vi.spyOn(console, "warn").mockImplementation(() => {});

        const result = await handleSequenceAction({ leadId: "lead-own", action: "EMAIL", teamId: "team-1" });

        expect(composeNodeA).toHaveBeenCalledTimes(3);
        expect(result).toEqual({ ok: false, held: "needs_attention" });
        expect(flagNeedsAttention).toHaveBeenCalledWith(expect.objectContaining({ channel: "EMAIL", leadId: "lead-own", teamId: "team-1" }));
        expect(emailService.sendEmail).not.toHaveBeenCalled();
        vi.mocked(composeNodeA).mockReset();
    });

    it("sends an operator-chosen A/B variant without asking for approval", async () => {
        vi.mocked(prisma.lead.findUnique).mockResolvedValueOnce(ownLead as any);
        vi.mocked(prisma.campaignVariant.findFirst).mockResolvedValueOnce({ id: "variant-1", campaignId: "campaign-1", subject: "S", body: "B" } as any);
        vi.mocked(emailService.sendEmail).mockResolvedValueOnce({ ok: true } as any);

        await handleSequenceAction({ leadId: "lead-own", action: "EMAIL", teamId: "team-1", variantId: "variant-1" });

        expect(gateAiMessage).not.toHaveBeenCalled();
        expect(emailService.sendEmail).toHaveBeenCalled();
    });

    it("holds an AI connection note for approval instead of sending it", async () => {
        vi.mocked(prisma.lead.findUnique).mockResolvedValueOnce(linkedInLead as any);
        vi.mocked(aiService.generateConnectionMessage).mockResolvedValueOnce("Hi there" as any);
        vi.mocked(gateAiMessage).mockResolvedValueOnce({ send: false, held: "approval", approvalId: "appr-2" });

        const result = await handleSequenceAction({ ...linkedInPayload, action: "CONNECT" });

        expect(result).toEqual({ ok: false, held: "approval" });
        expect(runLinkedInAction).not.toHaveBeenCalled();
        expect(gateAiMessage).toHaveBeenCalledWith(expect.objectContaining({ channel: "CONNECT", body: "Hi there" }));
    });

    it("trims an over-long AI connection note to LinkedIn's 200 characters, on a word boundary, before the gate", async () => {
        vi.mocked(prisma.lead.findUnique).mockResolvedValueOnce(linkedInLead as any);
        vi.mocked(aiService.generateConnectionMessage).mockResolvedValueOnce("word ".repeat(90) as any);
        vi.mocked(gateAiMessage).mockResolvedValueOnce({ send: false, held: "approval", approvalId: "appr-3" });

        await handleSequenceAction({ ...linkedInPayload, action: "CONNECT" });

        const body = vi.mocked(gateAiMessage).mock.calls.at(-1)![0].body;
        expect(body.length).toBeLessThanOrEqual(200);
        expect(body.endsWith("word")).toBe(true);
    });

    it("trims an over-long AI follow-up to 600 characters before the gate", async () => {
        vi.mocked(prisma.lead.findUnique).mockResolvedValueOnce(linkedInLead as any);
        vi.mocked(aiService.askAI).mockResolvedValueOnce("A sentence about your team's hiring plans. ".repeat(25) as any);
        vi.mocked(gateAiMessage).mockResolvedValueOnce({ send: false, held: "approval", approvalId: "appr-4" });

        await handleSequenceAction({ ...linkedInPayload, action: "MESSAGE" });

        const body = vi.mocked(gateAiMessage).mock.calls.at(-1)![0].body;
        expect(body.length).toBeLessThanOrEqual(600);
        expect(body.endsWith(".")).toBe(true);
        vi.mocked(aiService.askAI).mockReset();
    });

    it("sends no stand-in LinkedIn follow-up when the model returns nothing three times", async () => {
        vi.mocked(prisma.lead.findUnique).mockResolvedValueOnce(linkedInLead as any);
        vi.mocked(aiService.askAI).mockResolvedValue("" as any);

        const result = await handleSequenceAction({ ...linkedInPayload, action: "MESSAGE" });

        expect(aiService.askAI).toHaveBeenCalledTimes(3);
        expect(result).toEqual({ ok: false, held: "needs_attention" });
        expect(runLinkedInAction).not.toHaveBeenCalled();
        vi.mocked(aiService.askAI).mockReset();
    });

    it("sends the approved LinkedIn message as approved, without writing a new one, and marks it sent", async () => {
        vi.mocked(prisma.lead.findUnique).mockResolvedValueOnce(linkedInLead as any);
        vi.mocked(resolveApprovedMessage).mockResolvedValueOnce({ state: "ready", body: "The approved note" });

        await handleSequenceAction({ ...linkedInPayload, action: "CONNECT", approvedMessageId: "appr-2" } as any);

        expect(aiService.generateConnectionMessage).not.toHaveBeenCalled();
        expect(gateAiMessage).not.toHaveBeenCalled();
        expect(runLinkedInAction).toHaveBeenCalledWith({ action: "INMAIL", profileUrl: "https://linkedin.com/in/x", message: "The approved note" });
        expect(settleMessageApproval).toHaveBeenCalledWith("appr-2", "team-1", "SENT", undefined);
    });

    it("records a sent connection note with the prompt that wrote it, and holds it with the same provenance", async () => {
        vi.mocked(prisma.lead.findUnique).mockResolvedValueOnce(linkedInLead as any);
        vi.mocked(aiService.generateConnectionMessage).mockResolvedValueOnce("Hi there" as any);
        vi.mocked(gateAiMessage).mockResolvedValueOnce({ send: true } as any);

        await handleSequenceAction({ ...linkedInPayload, action: "CONNECT" });

        const provenance = expect.objectContaining({ node: "linkedin", prompts: expect.objectContaining({ draft: "linkedin.connect@v4" }) });
        expect(gateAiMessage).toHaveBeenCalledWith(expect.objectContaining({ copyProvenance: provenance }));
        expect(prisma.message.create).toHaveBeenCalledWith({
            data: expect.objectContaining({ leadId: "lead-1", content: "Hi there", direction: "OUTBOUND", platform: "LINKEDIN", status: "sent", copyProvenance: provenance }),
        });
    });

    it("records a sent follow-up, naming the follow-up prompt", async () => {
        vi.mocked(prisma.lead.findUnique).mockResolvedValueOnce(linkedInLead as any);
        vi.mocked(aiService.askAI).mockResolvedValueOnce("Following up" as any);
        vi.mocked(gateAiMessage).mockResolvedValueOnce({ send: true } as any);

        await handleSequenceAction({ ...linkedInPayload, action: "MESSAGE" });

        expect(prisma.message.create).toHaveBeenCalledWith({
            data: expect.objectContaining({ content: "Following up", copyProvenance: expect.objectContaining({ prompts: expect.objectContaining({ draft: "linkedin.followUp@v4" }) }) }),
        });
    });

    it("writes the follow-up with the earlier LinkedIn and email messages for that lead only", async () => {
        vi.mocked(prisma.lead.findUnique).mockResolvedValueOnce(linkedInLead as any);
        vi.mocked(prisma.message.findMany).mockResolvedValueOnce([
            { direction: "INBOUND", platform: "EMAIL", content: "<p>Not now, maybe in Q2.</p>", createdAt: new Date("2026-11-20T10:00:00Z") },
            { direction: "OUTBOUND", platform: "LINKEDIN", content: "Hi, saw your post on hiring.", createdAt: new Date("2026-11-10T10:00:00Z") },
        ] as any);
        vi.mocked(aiService.askAI).mockResolvedValueOnce("Following up" as any);
        vi.mocked(gateAiMessage).mockResolvedValueOnce({ send: false, held: "approval", approvalId: "appr-h" });

        await handleSequenceAction({ ...linkedInPayload, action: "MESSAGE" });

        expect(prisma.message.findMany).toHaveBeenCalledWith(expect.objectContaining({
            where: { leadId: "lead-1", platform: { in: ["LINKEDIN", "EMAIL"] }, status: { in: ["sent", "received"] } },
        }));
        const prompt = vi.mocked(aiService.askAI).mock.calls.at(-1)![0] as string;
        expect(prompt).toContain("[2026-11-10 LinkedIn, from us] Hi, saw your post on hiring.");
        expect(prompt).toContain("[2026-11-20 Email, from them] Not now, maybe in Q2.");
        expect(prompt.indexOf("2026-11-10")).toBeLessThan(prompt.indexOf("2026-11-20"));
    });

    it("records an approved message with the provenance it was held with, and none when it had none", async () => {
        const copyProvenance = { v: 1, node: "linkedin" };
        vi.mocked(prisma.lead.findUnique).mockResolvedValueOnce(linkedInLead as any);
        vi.mocked(resolveApprovedMessage).mockResolvedValueOnce({ state: "ready", body: "Approved", copyProvenance } as any);
        await handleSequenceAction({ ...linkedInPayload, action: "CONNECT", approvedMessageId: "appr-9" } as any);
        expect(prisma.message.create).toHaveBeenCalledWith({ data: expect.objectContaining({ content: "Approved", copyProvenance }) });

        vi.mocked(prisma.message.create).mockClear();
        vi.mocked(prisma.lead.findUnique).mockResolvedValueOnce(linkedInLead as any);
        vi.mocked(resolveApprovedMessage).mockResolvedValueOnce({ state: "ready", body: "Older hold" } as any);
        await handleSequenceAction({ ...linkedInPayload, action: "CONNECT", approvedMessageId: "appr-10" } as any);
        expect(vi.mocked(prisma.message.create).mock.calls[0][0].data).not.toHaveProperty("copyProvenance");
    });

    it("still finishes the step when recording the message fails", async () => {
        vi.mocked(prisma.lead.findUnique).mockResolvedValueOnce(linkedInLead as any);
        vi.mocked(resolveApprovedMessage).mockResolvedValueOnce({ state: "ready", body: "Approved" } as any);
        vi.mocked(prisma.message.create).mockRejectedValueOnce(new Error("db down"));
        const result = await handleSequenceAction({ ...linkedInPayload, action: "CONNECT", approvedMessageId: "appr-11" } as any);
        expect(result).toMatchObject({ ok: true });
        expect(SequenceService.scheduleNextStep).toHaveBeenCalled();
    });

    describe("LinkedIn critic", () => {
        beforeEach(() => {
            vi.mocked(linkedinCriticEnabled).mockReturnValue(true);
            vi.mocked(prisma.lead.findUnique).mockResolvedValueOnce(linkedInLead as any);
            vi.mocked(gateAiMessage).mockResolvedValueOnce({ send: true } as any);
        });

        it("reviews a connection note, sends the reviewed text and records the critic", async () => {
            vi.mocked(aiService.generateConnectionMessage).mockResolvedValueOnce("Draft note" as any);
            vi.mocked(reviewLinkedinDraft).mockResolvedValueOnce({ text: "Better note", critique: "corrected" });
            await handleSequenceAction({ ...linkedInPayload, action: "CONNECT" });
            expect(reviewLinkedinDraft).toHaveBeenCalledWith("connect", expect.any(String), "Draft note", "team-1", false, undefined);
            const provenance = expect.objectContaining({ critique: "corrected", prompts: expect.objectContaining({ critique: "linkedin.critique@v3" }) });
            expect(gateAiMessage).toHaveBeenCalledWith(expect.objectContaining({ body: "Better note", copyProvenance: provenance }));
            expect(prisma.message.create).toHaveBeenCalledWith({ data: expect.objectContaining({ content: "Better note", copyProvenance: provenance }) });
        });

        it("reviews a follow-up the same way", async () => {
            vi.mocked(aiService.askAI).mockResolvedValueOnce("Draft follow-up" as any);
            vi.mocked(reviewLinkedinDraft).mockResolvedValueOnce({ text: "Draft follow-up", critique: "passed" });
            await handleSequenceAction({ ...linkedInPayload, action: "MESSAGE" });
            expect(reviewLinkedinDraft).toHaveBeenCalledWith("followUp", expect.any(String), "Draft follow-up", "team-1", false, undefined);
            expect(gateAiMessage).toHaveBeenCalledWith(expect.objectContaining({ copyProvenance: expect.objectContaining({ critique: "passed" }) }));
        });

        it("does nothing when the switch is off", async () => {
            vi.mocked(linkedinCriticEnabled).mockReturnValue(false);
            vi.mocked(aiService.generateConnectionMessage).mockResolvedValueOnce("Draft note" as any);
            vi.mocked(reviewLinkedinDraft).mockClear();
            await handleSequenceAction({ ...linkedInPayload, action: "CONNECT" });
            expect(reviewLinkedinDraft).not.toHaveBeenCalled();
        });
    });

    describe("message check", () => {
        const email = { leadId: "lead-own", action: "EMAIL", teamId: "team-1" };
        const verdict = { v: 1, verdict: "SEND", reasons: [] };
        const gated = () => vi.mocked(gateAiMessage).mock.calls[0]![0];
        const lead = (row: object) => vi.mocked(prisma.lead.findUnique).mockResolvedValueOnce(row as any);
        beforeEach(() => {
            vi.mocked(linkedinCriticEnabled).mockReturnValue(false);
            vi.mocked(emailService.sendEmail).mockResolvedValue({ ok: true } as any);
        });

        it("gives the gate what the email was written from, as the writer left it", async () => {
            lead({ ...ownLead, jobTitle: "COO", company: "Acme", enrichedData: { industry: "Steel" } });
            vi.mocked(composeNodeA).mockImplementationOnce(async (input) => { input.knowledge_context = "- Acme: 3 new plants"; return { subject: "S", body: "B" } as any; });
            await handleSequenceAction(email);
            expect(gated().check!.prospect).toMatchObject({ title: "COO", company: "Acme", profile: expect.stringContaining("Steel"), buyer_signals: "- Acme: 3 new plants" });
            expect(gated().check!.given).toMatchObject({ prospect_company: "Acme", knowledge_context: "- Acme: 3 new plants" });
            expect(vi.mocked(composeNodeA).mock.calls[0]![4]).toBe(false);
        });

        it("with the team's switch on, has the critic read every sequence email", async () => {
            vi.mocked(messageChecksOn).mockResolvedValue(true);
            lead(ownLead);
            vi.mocked(composeNodeA).mockResolvedValueOnce({ subject: "S", body: "B" } as any);
            await handleSequenceAction(email);
            expect(vi.mocked(composeNodeA).mock.calls[0]![4]).toBe(true);
        });

        it("saves the verdict from the gate with the sent email, the retry and the LinkedIn message", async () => {
            const copyProvenance = { node: "A", check: verdict } as any;
            vi.mocked(gateAiMessage).mockResolvedValue({ send: true, copyProvenance });
            lead(ownLead);
            vi.mocked(composeNodeA).mockResolvedValueOnce({ subject: "S", body: "B" } as any);
            await handleSequenceAction(email);
            expect(vi.mocked(emailService.sendEmail).mock.calls[0]![3]).toMatchObject({ copyProvenance });

            lead(ownLead);
            vi.mocked(composeNodeA).mockResolvedValueOnce({ subject: "S", body: "B" } as any);
            vi.mocked(emailService.sendEmail).mockResolvedValueOnce({ success: false, error: "Mailbox throttle active until 2026-12-22T10:00:00.000Z." } as any);
            expect(await handleSequenceAction(email)).toMatchObject({ deferPayload: { savedDraft: { copyProvenance } } });

            for (const action of ["CONNECT", "MESSAGE"]) {
                vi.mocked(prisma.message.create).mockClear();
                lead(linkedInLead);
                vi.mocked(aiService.generateConnectionMessage).mockResolvedValue("Hi there" as any);
                vi.mocked(aiService.askAI).mockResolvedValue("Hi again" as any);
                await handleSequenceAction({ ...linkedInPayload, action });
                expect(vi.mocked(prisma.message.create).mock.calls[0]![0].data.copyProvenance).toBe(copyProvenance);
            }
        });

        it.each([["a new email", {}], ["a saved draft", { savedDraft: { subject: "S", body: "B" } }]])("gives the gate the lead's name for %s, so it can be masked", async (_name, extra) => {
            lead({ ...ownLead, fullName: "Asha Rao" });
            if (!("savedDraft" in extra)) vi.mocked(composeNodeA).mockResolvedValueOnce({ subject: "S", body: "B" } as any);
            await handleSequenceAction({ ...email, ...extra } as any);
            expect(gated().check!.name).toBe("Asha Rao");
        });

        it("asks again for a saved draft, without a list of what the writer was given", async () => {
            lead(ownLead);
            await handleSequenceAction({ ...email, savedDraft: { subject: "S", body: "B", copyProvenance: { check: verdict } } } as any);
            expect(gated()).toMatchObject({ body: "B", copyProvenance: { check: verdict }, check: { prospect: expect.any(Object) } });
            expect(gated().check).not.toHaveProperty("given");
        });

        it("keeps what the email was written from with a draft that has to wait", async () => {
            const wait = { success: false, error: "Mailbox throttle active until 2026-12-22T10:00:00.000Z." } as any;
            const signal = { buyer_signals: "- Acme: 3 new plants" };
            lead(ownLead);
            vi.mocked(composeNodeA).mockImplementationOnce(async (input) => { input.knowledge_context = signal.buyer_signals; return { subject: "S", body: "B" } as any; });
            vi.mocked(emailService.sendEmail).mockResolvedValueOnce(wait);
            const first = await handleSequenceAction(email) as any;
            expect(first.deferPayload.savedDraft.facts).toMatchObject(signal);

            vi.mocked(gateAiMessage).mockClear();
            lead(ownLead);
            vi.mocked(emailService.sendEmail).mockResolvedValueOnce(wait);
            const second = await handleSequenceAction(first.deferPayload) as any;
            expect(gated().check!.prospect).toMatchObject(signal);
            expect(second.deferPayload.savedDraft.facts).toMatchObject(signal);
        });

        it("with the team's switch on, the critic reads both LinkedIn messages, and the earlier talk with a follow-up", async () => {
            vi.mocked(messageChecksOn).mockResolvedValue(true);
            vi.mocked(reviewLinkedinDraft).mockResolvedValue({ text: "Read note", critique: "passed" });
            lead({ ...linkedInLead, fullName: "Asha Rao", company: "Acme", enrichedData: { industry: "Steel" } });
            vi.mocked(aiService.generateConnectionMessage).mockResolvedValueOnce("Draft note" as any);
            await handleSequenceAction({ ...linkedInPayload, action: "CONNECT" });
            expect(vi.mocked(reviewLinkedinDraft).mock.calls[0]).toEqual(["connect", expect.stringContaining("Steel"), "Draft note", "team-1", true, "Asha Rao"]);
            expect(gated()).toMatchObject({ body: "Read note", check: { prospect: { company: "Acme", profile: expect.stringContaining("Steel") }, given: expect.stringContaining("Steel") } });

            expect(gated().check!.name).toBe("Asha Rao");

            vi.mocked(gateAiMessage).mockClear();
            lead({ ...linkedInLead, fullName: "Asha Rao" });
            vi.mocked(prisma.message.findMany).mockResolvedValueOnce([{ direction: "INBOUND", platform: "EMAIL", content: "Ask me in 90 days", createdAt: new Date("2026-11-20T10:00:00Z") }] as any);
            vi.mocked(aiService.askAI).mockResolvedValueOnce("Draft follow-up" as any);
            await handleSequenceAction({ ...linkedInPayload, action: "MESSAGE" });
            expect(vi.mocked(reviewLinkedinDraft).mock.calls[1]).toEqual(["followUp", expect.stringContaining("90 days"), "Draft follow-up", "team-1", true, "Asha Rao"]);
            expect(gated().check).toMatchObject({ name: "Asha Rao", prospect: { conversation: expect.stringContaining("90 days") }, given: expect.stringContaining("90 days") });
            expect(vi.mocked(prisma.lead.findUnique).mock.calls.filter(([query]) => query.select?.fullName)).toHaveLength(2);
        });

        describe("an A/B version the team wrote", () => {
            const version = (body: string) => vi.mocked(prisma.campaignVariant.findFirst).mockResolvedValueOnce({ id: "variant-1", campaignId: "campaign-1", subject: "S", body } as any);
            const job = { ...email, variantId: "variant-1" };

            it("is held when a placeholder is still in it and the team's switch is on, and only then", async () => {
                vi.mocked(gateAiMessage).mockResolvedValue({ send: false, held: "approval", approvalId: "appr-1" });
                lead(ownLead); version("Hi [Name]");
                await handleSequenceAction(job);
                expect(gateAiMessage).not.toHaveBeenCalled();
                expect(emailService.sendEmail).toHaveBeenCalledTimes(1);

                vi.mocked(messageChecksOn).mockResolvedValue(true);
                lead(ownLead); version("Hi there");
                await handleSequenceAction(job);
                expect(gateAiMessage).not.toHaveBeenCalled();
                expect(emailService.sendEmail).toHaveBeenCalledTimes(2);

                lead(ownLead); version("Hi [Name]");
                expect(await handleSequenceAction(job)).toEqual({ ok: false, held: "approval" });
                expect(gated()).toMatchObject({ body: "Hi [Name]", holdForReview: expect.stringMatching(/^Held before sending: .*placeholder/) });
                expect(gated()).not.toHaveProperty("check");
                expect(emailService.sendEmail).toHaveBeenCalledTimes(2);
            });

            it("fills merge fields from the lead before sending, with the version's own fallback", async () => {
                lead({ ...ownLead, fullName: "Asha Rao", company: null });
                vi.mocked(prisma.campaignVariant.findFirst).mockResolvedValueOnce({ id: "variant-1", campaignId: "campaign-1", subject: "Hi {{firstName}}", body: "<p>Hi {{firstName}} at {{company|your team}}</p>" } as any);
                await handleSequenceAction(job);
                expect(emailService.sendEmail).toHaveBeenCalledWith("own@example.com", "Hi Asha", "<p>Hi Asha at your team</p>", expect.objectContaining({ variantId: "variant-1" }));
            });

            it("waits for a person, and does not send or count, when a field has no value for the lead", async () => {
                lead({ ...ownLead, fullName: null });
                version("Hi {{firstName}}");
                expect(await handleSequenceAction(job)).toEqual({ ok: false, held: "needs_attention" });
                expect(flagNeedsAttention).toHaveBeenCalledWith(expect.objectContaining({ leadId: "lead-own", channel: "EMAIL", reason: expect.stringContaining("{{firstName|there}}") }));
                expect(emailService.sendEmail).not.toHaveBeenCalled();
                expect(prisma.campaignVariant.update).not.toHaveBeenCalled();
            });

            it("goes out as a person approved it, not as it was, and still counts for the version", async () => {
                vi.mocked(messageChecksOn).mockResolvedValue(true);
                lead(ownLead); version("Hi {{firstName}}");
                vi.mocked(resolveApprovedMessage).mockResolvedValueOnce({ state: "ready", subject: "S", body: "Hi Asha" });
                await handleSequenceAction({ ...job, approvedMessageId: "appr-1" } as any);
                expect(gateAiMessage).not.toHaveBeenCalled();
                expect(emailService.sendEmail).toHaveBeenCalledWith("own@example.com", "S", "Hi Asha", expect.objectContaining({ variantId: "variant-1", idempotencyKey: "approved_message_appr-1" }));
                expect(prisma.campaignVariant.update).toHaveBeenCalledTimes(1);
            });
        });
    });

    it("does not send when the approval was already handled or has expired", async () => {
        vi.mocked(prisma.lead.findUnique).mockResolvedValueOnce(linkedInLead as any);
        vi.mocked(resolveApprovedMessage).mockResolvedValueOnce({ state: "expired" });

        const result = await handleSequenceAction({ ...linkedInPayload, action: "CONNECT", approvedMessageId: "appr-2" } as any);

        expect(result).toEqual({ ok: false, skipped: "expired" });
        expect(runLinkedInAction).not.toHaveBeenCalled();
    });

    it("sends the approved email once with an idempotency key tied to the approval, then continues the sequence", async () => {
        vi.mocked(prisma.lead.findUnique).mockResolvedValueOnce(ownLead as any);
        vi.mocked(resolveApprovedMessage).mockResolvedValueOnce({ state: "ready", subject: "Approved subject", body: "Approved body" });
        vi.mocked(emailService.sendEmail).mockResolvedValueOnce({ ok: true } as any);

        await handleSequenceAction({ leadId: "lead-own", action: "EMAIL", teamId: "team-1", approvedMessageId: "appr-3" } as any);

        expect(composeNodeA).not.toHaveBeenCalled();
        expect(emailService.sendEmail).toHaveBeenCalledWith("own@example.com", "Approved subject", "Approved body", expect.objectContaining({ idempotencyKey: "approved_message_appr-3" }));
        expect(settleMessageApproval).toHaveBeenCalledWith("appr-3", "team-1", "SENT", undefined);
        expect(SequenceService.scheduleNextStep).toHaveBeenCalled();
    });

    it("carries the draft's provenance to the held approval, and from the approval to the sent email", async () => {
        const provenance = { v: 1, node: "A", marker: "prov-x" };
        vi.mocked(prisma.lead.findUnique).mockResolvedValueOnce(ownLead as any);
        vi.mocked(composeNodeA).mockResolvedValueOnce({ subject: "Drafted subject", body: "Drafted body", provenance } as any);
        vi.mocked(gateAiMessage).mockResolvedValueOnce({ send: false, held: "approval", approvalId: "appr-9" });
        await handleSequenceAction({ leadId: "lead-own", action: "EMAIL", teamId: "team-1" } as any);
        expect(gateAiMessage).toHaveBeenCalledWith(expect.objectContaining({ copyProvenance: provenance }));

        vi.mocked(prisma.lead.findUnique).mockResolvedValueOnce(ownLead as any);
        vi.mocked(resolveApprovedMessage).mockResolvedValueOnce({ state: "ready", subject: "S", body: "B", copyProvenance: provenance } as any);
        vi.mocked(emailService.sendEmail).mockResolvedValueOnce({ ok: true } as any);
        await handleSequenceAction({ leadId: "lead-own", action: "EMAIL", teamId: "team-1", approvedMessageId: "appr-9" } as any);
        expect(emailService.sendEmail).toHaveBeenCalledWith("own@example.com", "S", "B", expect.objectContaining({ copyProvenance: provenance }));
    });

    it("sends a drafted email with no provenance when the draft carries none", async () => {
        vi.mocked(prisma.lead.findUnique).mockResolvedValueOnce(ownLead as any);
        vi.mocked(composeNodeA).mockResolvedValueOnce({ subject: "Drafted subject", body: "Drafted body" } as any);
        vi.mocked(emailService.sendEmail).mockResolvedValueOnce({ ok: true } as any);
        await handleSequenceAction({ leadId: "lead-own", action: "EMAIL", teamId: "team-1" } as any);
        expect(vi.mocked(emailService.sendEmail).mock.calls.at(-1)![3]).not.toHaveProperty("copyProvenance");
    });

    it("flags the approval needs-attention when sending the approved message throws", async () => {
        vi.mocked(prisma.lead.findUnique).mockResolvedValueOnce(linkedInLead as any);
        vi.mocked(resolveApprovedMessage).mockResolvedValueOnce({ state: "ready", body: "The approved note" });
        vi.mocked(runLinkedInAction).mockRejectedValueOnce(new Error("browser crashed"));

        await expect(handleSequenceAction({ ...linkedInPayload, action: "CONNECT", approvedMessageId: "appr-2" } as any)).rejects.toThrow("browser crashed");

        expect(settleMessageApproval).toHaveBeenCalledWith("appr-2", "team-1", "NEEDS_ATTENTION", expect.any(String));
    });
});

describe("handleSequenceAction EMAIL with no LinkedIn step before it", () => {
    it("does not tell the writer a profile visit happened", async () => {
        vi.mocked(prisma.lead.findUnique).mockResolvedValueOnce({
            id: "lead-own", email: "own@example.com", teamId: "team-1", campaignId: "campaign-1",
            campaign: { id: "campaign-1", teamId: "team-1" },
        } as any);
        vi.mocked(composeNodeA).mockResolvedValueOnce({ subject: "s", body: "b" } as any);
        vi.mocked(emailService.sendEmail).mockResolvedValueOnce({ success: true } as any);

        await handleSequenceAction({ leadId: "lead-own", url: "", action: "EMAIL", teamId: "team-1" });

        const input = vi.mocked(composeNodeA).mock.calls[0]![0];
        expect(`${input.signal_type} | ${input.extracted_signal} | ${input.outreach_timing}`).not.toMatch(/linkedin|profile visit/i);
        expect(JSON.stringify(input)).not.toContain("craftmyfunnel.live"); // our address is not the sender's
    });
});

describe("handleSequenceAction EMAIL refused by the email service", () => {
    beforeEach(() => {
        vi.mocked(prisma.lead.findUnique).mockResolvedValue({ id: "lead-own", teamId: "team-1", email: "a@b.com", campaignId: "c-1", campaign: { id: "c-1", teamId: "team-1", aiConfig: {} } } as any);
    });
    const run = () => handleSequenceAction({ leadId: "lead-own", action: "EMAIL", teamId: "team-1", savedDraft: { subject: "Saved", body: "Kept" } });

    it("waits out a throttle and does not move to the next step", async () => {
        vi.mocked(emailService.sendEmail).mockResolvedValue({ success: false, error: `Mailbox throttle active until ${new Date(Date.now() + 180_000).toISOString()}.` });

        await expect(run()).resolves.toMatchObject({ deferredSendingReason: "SEND_WAIT", deferPayload: { savedDraft: { subject: "Saved", body: "Kept" } } });
        expect(composeNodeA).not.toHaveBeenCalled();
        expect(SequenceService.scheduleNextStep).not.toHaveBeenCalled();
    });

    it("asks a person when the send fails, and does not move on", async () => {
        vi.mocked(emailService.sendEmail).mockResolvedValue({ success: false, error: "SMTP_SEND_FAILED" });

        await expect(run()).resolves.toMatchObject({ success: false });
        expect(flagNeedsAttention).toHaveBeenCalledWith(expect.objectContaining({ leadId: "lead-own", channel: "EMAIL" }));
        expect(SequenceService.scheduleNextStep).not.toHaveBeenCalled();
    });
});
