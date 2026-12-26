import { beforeEach, describe, expect, it, vi } from "vitest";

const db: any = vi.hoisted(() => ({
    message: { findMany: vi.fn(), findFirst: vi.fn(), count: vi.fn(), updateMany: vi.fn(), update: vi.fn() },
    whatsAppMessage: { findMany: vi.fn(), findFirst: vi.fn(), count: vi.fn(), updateMany: vi.fn(), update: vi.fn() },
    overseerNudge: { findMany: vi.fn(), count: vi.fn() },
    meeting: { findMany: vi.fn(), count: vi.fn() },
    lead: { update: vi.fn(), updateMany: vi.fn() },
    replyTracker: { findMany: vi.fn() },
}));
const m = vi.hoisted(() => ({
    waba: vi.fn(), flag: vi.fn(), consent: vi.fn(), revoke: vi.fn(), window: vi.fn(), record: vi.fn(),
    send: vi.fn(), humanAction: vi.fn(), suppress: vi.fn(), stop: vi.fn(), decisions: vi.fn(), guardrails: vi.fn(), approval: vi.fn(), hold: vi.fn(),
}));

vi.mock("@/lib/db", () => ({ prisma: db }));
vi.mock("@/modules/governance/messageApproval", () => ({ whatsAppApprovalRequired: m.approval, holdWhatsAppSend: m.hold }));
vi.mock("@/modules/creator-funnel/socialInbox", () => ({ REPLY_WINDOW_MS: 24 * 60 * 60 * 1000, sendSocialReply: vi.fn() }));
vi.mock("@/modules/whatsapp/wabaCredentials", () => ({ getTeamWabaConfig: m.waba }));
vi.mock("@/lib/flags/service", () => ({ FeatureFlagService: { isEnabled: m.flag } }));
vi.mock("@/modules/whatsapp/ConsentService", () => ({ ConsentService: { validateConsent: m.consent, revokeConsent: m.revoke } }));
vi.mock("@/modules/whatsapp/TemplateGuard", () => ({ TemplateGuard: { validateMessage: m.window, recordMessageSent: m.record } }));
vi.mock("@/services/WhatsAppService", () => ({ WhatsAppService: { sendMessage: m.send } }));
vi.mock("../replySubsequenceService", () => ({ onLeadHumanAction: m.humanAction }));
vi.mock("../replySubsequenceStore", () => ({ getReplyDecisionLeads: m.decisions }));
vi.mock("@/modules/email-campaigner/service/googleMailboxService", () => ({ recordSuppression: m.suppress }));
vi.mock("@/modules/email-campaigner/service/sequenceService", () => ({ SequenceService: { stopEnrollmentsForLead: m.stop } }));
vi.mock("@/modules/governance/service/guardrailService", () => ({ guardrailService: { evaluate: m.guardrails } }));
vi.mock("@/lib/crm/leadStageTransitions", () => ({ advanceLeadAfterMeetingScheduled: vi.fn(), advanceLeadToLost: vi.fn() }));

import { getInbox, getInboxCounts, markReplyDoNotContact, markReplyOutcome, markReplyRead, saveReplyLostReason, sendReply } from "../actionInboxService";

const at = (iso: string) => new Date(iso);
const emailReply = (id: string, createdAt: string) => ({
    id, leadId: `lead-${id}`, content: "email reply", platform: "EMAIL", isRead: false, sentimentScore: null, createdAt: at(createdAt),
    lead: { fullName: "E", company: null, email: "e@x.test", replyOutcome: null, socialContacts: [] }, emailEvent: null,
});
const whatsAppReply = (id: string, createdAt: string, lastInbound = createdAt) => ({
    id, leadId: `lead-${id}`, body: "whatsapp reply", isRead: false, createdAt: at(createdAt),
    lead: { fullName: null, company: null, email: null, phone: "919876543210", replyOutcome: null, whatsappMessages: [{ createdAt: at(lastInbound) }] },
});
const storedReply = { id: "wm-1", leadId: "lead-1", lead: { email: null, phone: "919876543210", status: "NEW" } };

beforeEach(() => {
    vi.clearAllMocks();
    db.message.findMany.mockResolvedValue([]);
    db.message.count.mockResolvedValue(0);
    db.whatsAppMessage.findMany.mockResolvedValue([]);
    db.whatsAppMessage.count.mockResolvedValue(0);
    db.overseerNudge.findMany.mockResolvedValue([]);
    db.overseerNudge.count.mockResolvedValue(0);
    db.meeting.findMany.mockResolvedValue([]);
    db.meeting.count.mockResolvedValue(0);
    db.replyTracker.findMany.mockResolvedValue([]);
    m.decisions.mockResolvedValue(new Set());
    m.waba.mockResolvedValue({ phoneNumberId: "pn-1", accessToken: "token" });
    m.flag.mockResolvedValue(true);
    m.consent.mockResolvedValue({ hasConsent: true });
    m.window.mockResolvedValue({ isValid: true, requiresTemplate: false });
    m.send.mockResolvedValue({ providerMessageId: "wamid.IN" });
    m.stop.mockResolvedValue({ stopped: 0 });
    m.approval.mockResolvedValue(false);
    m.guardrails.mockResolvedValue({ isSafe: true, violations: [] });
    db.whatsAppMessage.findFirst.mockResolvedValue(storedReply);
});

describe("WhatsApp replies in the inbox list", () => {
    it("merges WhatsApp and email replies newest-first across pages, with the team's WhatsApp rows only", async () => {
        db.message.findMany.mockResolvedValue([emailReply("e3", "2026-11-29T09:00:00Z"), emailReply("e1", "2026-11-29T07:00:00Z")]);
        db.whatsAppMessage.findMany.mockResolvedValue([whatsAppReply("w4", "2026-11-29T10:00:00Z"), whatsAppReply("w2", "2026-11-29T08:00:00Z")]);
        db.message.count.mockResolvedValue(2);
        db.whatsAppMessage.count.mockResolvedValue(2);

        const page2 = await getInbox("team-a", { page: 2, limit: 2 });

        expect(page2.replies.items.map((item) => item.id)).toEqual(["wa_w2", "e1"]);
        expect(page2.replies.total).toBe(4);
        expect(db.whatsAppMessage.findMany).toHaveBeenCalledWith(expect.objectContaining({
            where: { teamId: "team-a", direction: "INBOUND" }, orderBy: { createdAt: "desc" }, take: 4,
        }));
    });

    it("shows a WhatsApp reply's platform, phone and 24-hour window from the lead's latest message", async () => {
        db.whatsAppMessage.findMany.mockResolvedValue([whatsAppReply("w1", "2026-11-28T10:00:00Z", "2026-11-29T06:00:00Z")]);

        const [item] = (await getInbox("team-a", { page: 1, limit: 20 })).replies.items;

        expect(item).toMatchObject({
            id: "wa_w1", platform: "WHATSAPP", handle: "919876543210", canScheduleReply: false, suggestion: null,
            replyWindowEndsAt: at("2026-11-30T06:00:00Z"),
        });
    });

    it("adds unread WhatsApp replies to the unread count", async () => {
        db.message.count.mockResolvedValue(2);
        db.whatsAppMessage.count.mockResolvedValue(3);

        const counts = await getInboxCounts("team-a");

        expect(counts.unreadReplies).toBe(5);
        expect(db.whatsAppMessage.count).toHaveBeenCalledWith({ where: { teamId: "team-a", direction: "INBOUND", isRead: false } });
    });
});

describe("WhatsApp reply actions", () => {
    it("marks a WhatsApp reply read within the caller's team", async () => {
        db.whatsAppMessage.updateMany.mockResolvedValue({ count: 1 });

        await markReplyRead("team-a", "wa_wm-1");

        expect(db.whatsAppMessage.updateMany).toHaveBeenCalledWith({ where: { id: "wm-1", teamId: "team-a", direction: "INBOUND" }, data: { isRead: true } });
        expect(db.message.updateMany).not.toHaveBeenCalled();
    });

    it("404s a WhatsApp reply from another team", async () => {
        db.whatsAppMessage.updateMany.mockResolvedValue({ count: 0 });

        await expect(markReplyRead("team-a", "wa_other")).rejects.toMatchObject({ statusCode: 404 });
    });

    it("records an outcome on the lead and marks the WhatsApp reply read", async () => {
        await markReplyOutcome("team-a", "wa_wm-1", "interested");

        expect(db.lead.update).toHaveBeenCalledWith({ where: { id: "lead-1" }, data: { replyOutcome: "interested" } });
        expect(db.whatsAppMessage.update).toHaveBeenCalledWith({ where: { id: "wm-1" }, data: { isRead: true } });
        expect(db.message.update).not.toHaveBeenCalled();
    });

    it("saves why the lead said no on WhatsApp", async () => {
        db.lead.updateMany.mockResolvedValue({ count: 1 });

        await saveReplyLostReason("team-a", "wa_wm-1", { reason: "BAD_TIMING" });

        expect(db.lead.updateMany).toHaveBeenCalledWith(expect.objectContaining({
            where: expect.objectContaining({ id: "lead-1", teamId: "team-a" }), data: { lostReason: "BAD_TIMING", lostNote: null },
        }));
        expect(db.message.findFirst).not.toHaveBeenCalled();
    });

    it("do-not-contact revokes WhatsApp consent even when the lead has no email", async () => {
        const result = await markReplyDoNotContact("team-a", "wa_wm-1", "user-1");

        expect(m.revoke).toHaveBeenCalledWith("lead-1", "user-1", "Asked not to be contacted (Inbox)", "WHATSAPP");
        expect(m.suppress).not.toHaveBeenCalled();
        expect(db.lead.update).toHaveBeenCalledWith({ where: { id: "lead-1" }, data: { replyOutcome: "not_interested" } });
        expect(result.suppressed).toBe(true);
    });

    it("do-not-contact also suppresses the lead's email when there is one", async () => {
        db.whatsAppMessage.findFirst.mockResolvedValue({ ...storedReply, lead: { email: "lead@x.test", phone: "919876543210" } });

        await markReplyDoNotContact("team-a", "wa_wm-1", "user-1");

        expect(m.suppress).toHaveBeenCalledWith(expect.objectContaining({ teamId: "team-a", email: "lead@x.test", leadId: "lead-1" }));
    });
});

describe("replying on WhatsApp from the inbox", () => {
    it("sends free text from the team's number, records it and marks the reply read", async () => {
        const result = await sendReply({ teamId: "team-a", userId: "user-1", messageId: "wa_wm-1", content: "Happy to help" });

        expect(m.send).toHaveBeenCalledWith("lead-1", "Happy to help", false, "919876543210", { phoneNumberId: "pn-1", accessToken: "token" });
        expect(m.record).toHaveBeenCalledWith("lead-1", "Happy to help", false, "wamid.IN");
        expect(m.humanAction).toHaveBeenCalledWith("team-a", "lead-1", "user-1", "manual_reply");
        expect(db.whatsAppMessage.update).toHaveBeenCalledWith({ where: { id: "wm-1" }, data: { isRead: true } });
        expect(result).toEqual({ sent: true, platform: "WHATSAPP" });
    });

    it("holds the reply for approval, sending and recording nothing, when the team reviews WhatsApp sends", async () => {
        m.approval.mockResolvedValue(true);
        m.hold.mockResolvedValue({ send: false, held: "approval", approvalId: "appr-1" });

        const result = await sendReply({ teamId: "team-a", userId: "user-1", messageId: "wa_wm-1", content: "Happy to help" });

        expect(result).toEqual({ sent: false, pendingApproval: true, approvalId: "appr-1", platform: "WHATSAPP" });
        expect(m.hold).toHaveBeenCalledWith(expect.objectContaining({ teamId: "team-a", leadId: "lead-1", message: "Happy to help" }));
        expect(m.send).not.toHaveBeenCalled();
        expect(m.record).not.toHaveBeenCalled();
    });

    it.each([
        ["WhatsApp is not connected", () => m.waba.mockResolvedValue(null), "WABA_NOT_CONNECTED"],
        ["WhatsApp sending is turned off", () => m.flag.mockResolvedValue(false), "WHATSAPP_OUTBOUND_DISABLED"],
        ["consent is missing or revoked", () => m.consent.mockResolvedValue({ hasConsent: false, reason: "WHATSAPP consent was revoked" }), "WHATSAPP_NO_CONSENT"],
        ["the 24-hour window has closed", () => m.window.mockResolvedValue({ isValid: false, requiresTemplate: true }), "WHATSAPP_WINDOW_CLOSED"],
        ["the team's guardrails block the text", () => m.guardrails.mockResolvedValue({ isSafe: false, violations: [{ reason: "Blocked phrase" }] }), "GUARDRAIL_BLOCKED"],
    ])("sends nothing when %s", async (_case, arrange, code) => {
        arrange();

        await expect(sendReply({ teamId: "team-a", userId: "user-1", messageId: "wa_wm-1", content: "Hi" })).rejects.toMatchObject({ code });
        expect(m.send).not.toHaveBeenCalled();
        expect(m.record).not.toHaveBeenCalled();
    });

    it.each(["DNC", "do_not_contact", "OPT_OUT", "UNSUBSCRIBED"])("sends nothing to a lead marked %s", async (status) => {
        db.whatsAppMessage.findFirst.mockResolvedValue({ ...storedReply, lead: { ...storedReply.lead, status } });

        await expect(sendReply({ teamId: "team-a", userId: "user-1", messageId: "wa_wm-1", content: "Hi" }))
            .rejects.toMatchObject({ statusCode: 409, code: "LEAD_DO_NOT_CONTACT" });
        expect(db.whatsAppMessage.findFirst).toHaveBeenCalledWith(expect.objectContaining({
            select: expect.objectContaining({ lead: { select: { email: true, phone: true, status: true } } }),
        }));
        expect(m.send).not.toHaveBeenCalled();
        expect(m.humanAction).not.toHaveBeenCalled();
    });

    it.each(["BOUNCED", "STOPPED"])("still answers on WhatsApp when the email status is %s", async (status) => {
        db.whatsAppMessage.findFirst.mockResolvedValue({ ...storedReply, lead: { ...storedReply.lead, status } });

        await sendReply({ teamId: "team-a", userId: "user-1", messageId: "wa_wm-1", content: "Hi" });

        expect(m.send).toHaveBeenCalledTimes(1);
    });

    it("does not record a message WhatsApp refused", async () => {
        m.send.mockRejectedValue(new Error("Graph 400"));

        await expect(sendReply({ teamId: "team-a", userId: "user-1", messageId: "wa_wm-1", content: "Hi" })).rejects.toMatchObject({ code: "SEND_FAILED" });
        expect(m.record).not.toHaveBeenCalled();
        expect(db.whatsAppMessage.update).not.toHaveBeenCalled();
    });

    it("refuses a scheduled send for a WhatsApp reply", async () => {
        await expect(sendReply({ teamId: "team-a", userId: "user-1", messageId: "wa_wm-1", content: "Hi", scheduledJobId: "job-1" }))
            .rejects.toMatchObject({ code: "REPLY_PLATFORM_CHANGED" });
        expect(m.send).not.toHaveBeenCalled();
    });
});
