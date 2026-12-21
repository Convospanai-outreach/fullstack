import { beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({
    prisma: { lead: { findFirst: vi.fn() }, whatsAppMessage: { updateMany: vi.fn() } },
    resolveApprovedMessage: vi.fn(),
    settleMessageApproval: vi.fn(),
    validateConsent: vi.fn(),
    validateMessage: vi.fn(),
    recordMessageSent: vi.fn(),
    getTeamWabaConfig: vi.fn(),
    sendMessage: vi.fn(),
}));

vi.mock("@/lib/db", () => ({ prisma: m.prisma }));
vi.mock("@/modules/governance/messageApproval", () => ({ resolveApprovedMessage: m.resolveApprovedMessage, settleMessageApproval: m.settleMessageApproval }));
vi.mock("@/modules/whatsapp/ConsentService", () => ({ ConsentService: { validateConsent: m.validateConsent } }));
vi.mock("@/modules/whatsapp/TemplateGuard", () => ({ TemplateGuard: { validateMessage: m.validateMessage, recordMessageSent: m.recordMessageSent } }));
vi.mock("@/modules/whatsapp/wabaCredentials", () => ({ getTeamWabaConfig: m.getTeamWabaConfig }));
vi.mock("@/services/WhatsAppService", () => ({ WhatsAppService: { sendMessage: m.sendMessage } }));

import { handleWhatsAppSend } from "../whatsappSendHandler";

const payload = { approvedMessageId: "appr-1", teamId: "team-1", leadId: "lead-1" };

beforeEach(() => {
    vi.resetAllMocks();
    m.resolveApprovedMessage.mockResolvedValue({ state: "ready", body: "Hello" });
    m.prisma.lead.findFirst.mockResolvedValue({ phone: "+911", status: "NEW" });
    m.getTeamWabaConfig.mockResolvedValue({ phoneNumberId: "pn", accessToken: "tok" });
    m.validateConsent.mockResolvedValue({ hasConsent: true });
    m.validateMessage.mockResolvedValue({ isValid: true });
    m.sendMessage.mockResolvedValue({ providerMessageId: "wamid.1" });
});

describe("handleWhatsAppSend", () => {
    it("sends the approved text, records the wamid and marks the approval sent", async () => {
        expect(await handleWhatsAppSend(payload)).toEqual({ sent: true });
        expect(m.sendMessage).toHaveBeenCalledWith("lead-1", "Hello", false, "+911", { phoneNumberId: "pn", accessToken: "tok" });
        expect(m.recordMessageSent).toHaveBeenCalledWith("lead-1", "Hello", false, "wamid.1");
        expect(m.settleMessageApproval).toHaveBeenCalledWith("appr-1", "team-1", "SENT");
    });

    it("sends nothing when the approval was already handled", async () => {
        m.resolveApprovedMessage.mockResolvedValue({ state: "already_handled" });
        expect(await handleWhatsAppSend(payload)).toEqual({ skipped: "already_handled" });
        expect(m.sendMessage).not.toHaveBeenCalled();
    });

    it.each([
        ["the lead opted out", () => m.prisma.lead.findFirst.mockResolvedValue({ phone: "+911", status: "DO_NOT_CONTACT" })],
        ["consent was withdrawn", () => m.validateConsent.mockResolvedValue({ hasConsent: false, reason: "revoked" })],
        ["WhatsApp was disconnected", () => m.getTeamWabaConfig.mockResolvedValue(null)],
        ["the 24-hour window closed", () => m.validateMessage.mockResolvedValue({ isValid: false })],
        ["WhatsApp refuses the message", () => m.sendMessage.mockResolvedValue(null)],
    ])("hands the message back to a person, unsent, when %s", async (_label, arrange) => {
        arrange();
        const result = await handleWhatsAppSend(payload);
        expect(result).toMatchObject({ skipped: "needs_attention" });
        expect(m.settleMessageApproval).toHaveBeenCalledWith("appr-1", "team-1", "NEEDS_ATTENTION", expect.any(String));
        expect(m.recordMessageSent).not.toHaveBeenCalled();
    });
    it("hands the approval to a person when a check throws after it was claimed", async () => {
        m.prisma.lead.findFirst.mockRejectedValue(new Error("db down"));
        await expect(handleWhatsAppSend(payload)).rejects.toThrow("db down");
        expect(m.settleMessageApproval).toHaveBeenCalledWith("appr-1", "team-1", "NEEDS_ATTENTION", expect.any(String));
    });

    it("still marks the approval sent when recording the sent message fails", async () => {
        m.recordMessageSent.mockRejectedValue(new Error("write failed"));
        vi.spyOn(console, "error").mockImplementation(() => {});
        expect(await handleWhatsAppSend(payload)).toEqual({ sent: true });
        expect(m.settleMessageApproval).toHaveBeenCalledWith("appr-1", "team-1", "SENT");
    });

    it("does not report a sent message as unsent when marking the approval sent fails", async () => {
        m.settleMessageApproval.mockRejectedValueOnce(new Error("db down"));
        expect(await handleWhatsAppSend(payload)).toEqual({ sent: true });
        expect(m.settleMessageApproval).not.toHaveBeenCalledWith("appr-1", "team-1", "NEEDS_ATTENTION", expect.any(String));
    });

    it("hands the approval to a person when resolving it fails after it was claimed", async () => {
        m.resolveApprovedMessage.mockRejectedValue(new Error("db down"));
        await expect(handleWhatsAppSend(payload)).rejects.toThrow("db down");
        expect(m.settleMessageApproval).toHaveBeenCalledWith("appr-1", "team-1", "NEEDS_ATTENTION", expect.any(String));
    });

    it("marks the Inbox reply read once its approved answer is sent", async () => {
        expect(await handleWhatsAppSend({ ...payload, replyMessageId: "reply-1" })).toEqual({ sent: true });
        expect(m.prisma.whatsAppMessage.updateMany).toHaveBeenCalledWith({ where: { id: "reply-1", teamId: "team-1" }, data: { isRead: true } });
    });
});
