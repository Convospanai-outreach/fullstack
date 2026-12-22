import { beforeEach, describe, expect, it, Mock, vi, beforeAll, afterAll, afterEach } from "vitest";

// These tests cover the guarded behavior, which is off unless the flag is set.
beforeEach(() => { vi.stubEnv("MAILBOX_REPUTATION_GUARD", "true"); });
afterEach(() => { vi.unstubAllEnvs(); });
import { DEFAULT_EMAIL_FOOTER_TEXT, emailService, resolveEmailFooterText } from "../emailService";
import { prisma } from "@/lib/db";
import { sendViaSMTP } from "@/lib/email/smtpClient";
import { ensureLegacySmtpMailbox, getSmtpConfig, sendViaSmtpMailbox } from "../smtpConfigService";
import { isSuppressed, mailboxQuotaWaitReason, reserveMailboxSend, selectMailboxForSend, sendViaGmailMailbox } from "../googleMailboxService";
import { sendViaResendMailbox } from "../resendMailboxService";

const { mockPrisma } = vi.hoisted(() => ({
    mockPrisma: {
        lead: { findUnique: vi.fn() },
        campaign: { findUnique: vi.fn() },
        email: { create: vi.fn() },
        team: { findUnique: vi.fn().mockResolvedValue({ mailingAddress: null }) },
        connectedMailbox: { findFirst: vi.fn() },
        campaignAttachment: { findMany: vi.fn().mockResolvedValue([]) },
    },
}));

vi.mock("@/lib/db", () => ({ prisma: mockPrisma }));
vi.mock("@/lib/email/smtpClient", () => ({ sendViaSMTP: vi.fn() }));
vi.mock("../smtpConfigService", () => ({ ensureLegacySmtpMailbox: vi.fn(), getSmtpConfig: vi.fn(), sendViaSmtpMailbox: vi.fn() }));
vi.mock("../googleMailboxService", () => ({
    isSuppressed: vi.fn(),
    selectMailboxForSend: vi.fn(),
    mailboxQuotaWaitReason: vi.fn().mockResolvedValue(null),
    reserveMailboxSend: vi.fn().mockResolvedValue({ ok: true }),
    releaseMailboxSend: vi.fn(),
    sendViaGmailMailbox: vi.fn(),
    signTrackedUrl: vi.fn(() => "tracking-signature"),
}));
vi.mock("../resendMailboxService", () => ({ sendViaResendMailbox: vi.fn() }));
vi.mock("@/modules/governance/lawfulBasis", () => ({
    checkSendGate: vi.fn().mockResolvedValue({ allowed: true }),
    NO_LAWFUL_BASIS_REASON: "No consent or proven public source",
}));
import { checkSendGate } from "@/modules/governance/lawfulBasis";

const metadata = {
    teamId: "team-1",
    userId: "user-1",
    leadId: "lead-1",
    campaignId: "campaign-1",
};

const smtpConfig = {
    host: "smtp.example.test",
    port: 587,
    secure: false,
    user: "smtp-user",
    password: "smtp-password",
    fromName: "Sender",
    fromEmail: "sender@example.test",
};

function gmailFailure(
    error: "GMAIL_SEND_PRE_DISPATCH_FAILED" | "GMAIL_SEND_REJECTED" | "GMAIL_SEND_TIMEOUT" | "GMAIL_SEND_FAILED" | "GMAIL_SEND_RESPONSE_INVALID",
    outcome: "PRE_DISPATCH_NO_SEND" | "EXPLICIT_REJECTION" | "AMBIGUOUS",
    fallbackAllowed: boolean,
) {
    return { success: false as const, error, outcome, fallbackAllowed };
}

function sentEmailData() {
    return (prisma.email.create as Mock).mock.calls[0][0].data;
}

describe("emailService Gmail fallback policy", () => {
    beforeEach(() => {
        vi.clearAllMocks();
        (isSuppressed as Mock).mockResolvedValue(false);
        (prisma.lead.findUnique as Mock).mockResolvedValue(null);
        (prisma.campaign.findUnique as Mock).mockResolvedValue(null);
        (selectMailboxForSend as Mock).mockResolvedValue(null);
        (ensureLegacySmtpMailbox as Mock).mockResolvedValue({ id: "legacy-smtp", status: "CONNECTED", config: smtpConfig });
        (sendViaSMTP as Mock).mockResolvedValue({ success: true, messageId: "smtp-message-1" });
        (prisma.email.create as Mock).mockResolvedValue({ id: "email-1" });
    });

    it("sends through the pre-guard SMTP path, with no mailbox hold or reservation, while the guard flag is off", async () => {
        vi.unstubAllEnvs();
        (getSmtpConfig as Mock).mockResolvedValue(smtpConfig);

        await expect(emailService.sendEmail("recipient@example.test", "Subject", "<p>Body</p>", metadata))
            .resolves.toMatchObject({ success: true, deliveryProvider: "SMTP" });

        expect(ensureLegacySmtpMailbox).not.toHaveBeenCalled();
        expect(sendViaSMTP).toHaveBeenCalledTimes(1);
    });

    it("persists a successful Gmail delivery and never loads SMTP", async () => {
        (selectMailboxForSend as Mock).mockResolvedValue({ id: "gmail-mailbox-1" });
        (sendViaGmailMailbox as Mock).mockResolvedValue({
            success: true,
            deliveryProvider: "GMAIL_API",
            mailboxId: "gmail-mailbox-1",
            messageId: "gmail-message-1",
            threadId: "gmail-thread-1",
        });

        await expect(emailService.sendEmail("recipient@example.test", "Subject", "<p>Body</p>", metadata))
            .resolves.toEqual({ success: true, providerId: "gmail-message-1", deliveryProvider: "GMAIL_API" });

        expect(ensureLegacySmtpMailbox).not.toHaveBeenCalled();
        expect(sendViaSMTP).not.toHaveBeenCalled();
        expect(sentEmailData()).toEqual(expect.objectContaining({
            deliveryProvider: "GMAIL_API",
            mailboxId: "gmail-mailbox-1",
            providerId: "gmail-message-1",
            threadId: "gmail-thread-1",
        }));
    });

    it("saves the copy provenance on the sent email, and none when the caller gave none", async () => {
        await emailService.sendEmail("recipient@example.test", "Subject", "<p>Body</p>", { ...metadata, copyProvenance: { v: 1, marker: "prov-x" } } as any);
        expect(sentEmailData()).toEqual(expect.objectContaining({ copyProvenance: { v: 1, marker: "prov-x" } }));

        (prisma.email.create as Mock).mockClear();
        await emailService.sendEmail("recipient@example.test", "Subject", "<p>Body</p>", metadata);
        expect(sentEmailData()).not.toHaveProperty("copyProvenance");
    });

    it("uses SMTP as primary when no Gmail mailbox is selected", async () => {
        await expect(emailService.sendEmail("recipient@example.test", "Subject", "<p>Body</p>", metadata))
            .resolves.toEqual({ success: true, providerId: "smtp-message-1", deliveryProvider: "SMTP" });

        expect(sendViaGmailMailbox).not.toHaveBeenCalled();
        expect(sendViaSMTP).toHaveBeenCalledTimes(1);
        expect(sentEmailData()).toEqual(expect.objectContaining({
            deliveryProvider: "SMTP",
            mailboxId: "legacy-smtp",
            providerId: "smtp-message-1",
        }));
        expect(sentEmailData()).not.toHaveProperty("threadId");
    });

    it("applies the connected mailbox limit before sending through a converted legacy SMTP config", async () => {
        vi.mocked(reserveMailboxSend).mockResolvedValueOnce({ ok: false, reason: "GROWTH_CAP" });
        await expect(emailService.sendEmail("recipient@example.test", "Subject", "<p>Body</p>", metadata))
            .resolves.toEqual({ success: false, error: "GROWTH_CAP", preDispatch: true });
        expect(reserveMailboxSend).toHaveBeenCalledWith("team-1", "legacy-smtp");
        expect(sendViaSMTP).not.toHaveBeenCalled();
    });

    it("uses SMTP once after a Gmail HTTP 400 explicit rejection and persists SMTP evidence", async () => {
        (selectMailboxForSend as Mock).mockResolvedValue({ id: "gmail-mailbox-1" });
        (sendViaGmailMailbox as Mock).mockResolvedValue(gmailFailure("GMAIL_SEND_REJECTED", "EXPLICIT_REJECTION", true));

        await expect(emailService.sendEmail("recipient@example.test", "Subject", "<p>Body</p>", metadata))
            .resolves.toEqual({ success: true, providerId: "smtp-message-1", deliveryProvider: "SMTP" });

        expect(sendViaSMTP).toHaveBeenCalledTimes(1);
        expect(sentEmailData()).toEqual(expect.objectContaining({ deliveryProvider: "SMTP", mailboxId: "legacy-smtp" }));
    });

    it.each([401, 403])("uses approved SMTP fallback after Gmail HTTP %s explicit rejection", async () => {
        (selectMailboxForSend as Mock).mockResolvedValue({ id: "gmail-mailbox-1" });
        (sendViaGmailMailbox as Mock).mockResolvedValue(gmailFailure("GMAIL_SEND_REJECTED", "EXPLICIT_REJECTION", true));

        await expect(emailService.sendEmail("recipient@example.test", "Subject", "<p>Body</p>", metadata))
            .resolves.toEqual(expect.objectContaining({ success: true, deliveryProvider: "SMTP" }));
        expect(sendViaSMTP).toHaveBeenCalledTimes(1);
    });

    it("uses approved SMTP fallback after Gmail HTTP 429 explicit rejection", async () => {
        (selectMailboxForSend as Mock).mockResolvedValue({ id: "gmail-mailbox-1" });
        (sendViaGmailMailbox as Mock).mockResolvedValue(gmailFailure("GMAIL_SEND_REJECTED", "EXPLICIT_REJECTION", true));

        await expect(emailService.sendEmail("recipient@example.test", "Subject", "<p>Body</p>", metadata))
            .resolves.toEqual(expect.objectContaining({ success: true, deliveryProvider: "SMTP" }));
        expect(sendViaSMTP).toHaveBeenCalledTimes(1);
    });

    it.each([
        ["HTTP 500", "GMAIL_SEND_FAILED"],
        ["timeout", "GMAIL_SEND_TIMEOUT"],
        ["network failure", "GMAIL_SEND_FAILED"],
        ["malformed 2xx response", "GMAIL_SEND_RESPONSE_INVALID"],
    ] as const)("does not fall back to SMTP after ambiguous Gmail %s", async (_caseName, error) => {
        (selectMailboxForSend as Mock).mockResolvedValue({ id: "gmail-mailbox-1" });
        (sendViaGmailMailbox as Mock).mockResolvedValue(gmailFailure(error, "AMBIGUOUS", false));

        await expect(emailService.sendEmail("recipient@example.test", "Subject", "<p>Body</p>", metadata))
            .resolves.toEqual({ success: false, error });

        expect(ensureLegacySmtpMailbox).not.toHaveBeenCalled();
        expect(sendViaSMTP).not.toHaveBeenCalled();
        expect(prisma.email.create).not.toHaveBeenCalled();
    });

    it("permits SMTP fallback after a definite Gmail pre-dispatch failure", async () => {
        (selectMailboxForSend as Mock).mockResolvedValue({ id: "gmail-mailbox-1" });
        (sendViaGmailMailbox as Mock).mockResolvedValue(gmailFailure("GMAIL_SEND_PRE_DISPATCH_FAILED", "PRE_DISPATCH_NO_SEND", true));

        await expect(emailService.sendEmail("recipient@example.test", "Subject", "<p>Body</p>", metadata))
            .resolves.toEqual({ success: true, providerId: "smtp-message-1", deliveryProvider: "SMTP" });
        expect(sendViaSMTP).toHaveBeenCalledTimes(1);
        expect(sentEmailData()).toEqual(expect.objectContaining({ deliveryProvider: "SMTP", mailboxId: "legacy-smtp" }));
    });

    it("returns a sanitized SMTP failure after an approved Gmail fallback", async () => {
        (selectMailboxForSend as Mock).mockResolvedValue({ id: "gmail-mailbox-1" });
        (sendViaGmailMailbox as Mock).mockResolvedValue(gmailFailure("GMAIL_SEND_REJECTED", "EXPLICIT_REJECTION", true));
        (sendViaSMTP as Mock).mockResolvedValue({ success: false, error: "SMTP credential detail must remain private" });

        await expect(emailService.sendEmail("recipient@example.test", "Subject", "<p>Body</p>", metadata))
            .resolves.toEqual({ success: false, error: "SMTP_SEND_FAILED" });
        expect(prisma.email.create).not.toHaveBeenCalled();
    });

    it("does not send through either transport for a suppressed recipient", async () => {
        (isSuppressed as Mock).mockResolvedValue(true);

        await expect(emailService.sendEmail("recipient@example.test", "Subject", "<p>Body</p>", metadata))
            .resolves.toEqual({ success: false, error: "RECIPIENT_SUPPRESSED" });
        expect(sendViaGmailMailbox).not.toHaveBeenCalled();
        expect(sendViaSMTP).not.toHaveBeenCalled();
    });

    it.each(["STOPPED", "REPLIED"])("keeps a %s lead paused without sending", async (status) => {
        (prisma.lead.findUnique as Mock).mockResolvedValue({ status, teamId: metadata.teamId });

        await expect(emailService.sendEmail("recipient@example.test", "Subject", "<p>Body</p>", metadata))
            .resolves.toEqual({ success: false, error: "LEAD_SEQUENCE_PAUSED" });
        expect(sendViaGmailMailbox).not.toHaveBeenCalled();
        expect(sendViaSMTP).not.toHaveBeenCalled();
    });

    it("rejects a leadId that belongs to a different team", async () => {
        (prisma.lead.findUnique as Mock).mockResolvedValue({ status: "new", teamId: "team-other" });

        await expect(emailService.sendEmail("recipient@example.test", "Subject", "<p>Body</p>", metadata))
            .resolves.toEqual({ success: false, error: "LEAD_TEAM_MISMATCH" });
        expect(sendViaGmailMailbox).not.toHaveBeenCalled();
        expect(sendViaSMTP).not.toHaveBeenCalled();
        expect(prisma.email.create).not.toHaveBeenCalled();
    });

    it("rejects a campaignId that belongs to a different team", async () => {
        (prisma.campaign.findUnique as Mock).mockResolvedValue({ teamId: "team-other" });

        await expect(emailService.sendEmail("recipient@example.test", "Subject", "<p>Body</p>", metadata))
            .resolves.toEqual({ success: false, error: "CAMPAIGN_TEAM_MISMATCH" });
        expect(sendViaGmailMailbox).not.toHaveBeenCalled();
        expect(sendViaSMTP).not.toHaveBeenCalled();
        expect(prisma.email.create).not.toHaveBeenCalled();
    });
});

describe("resolveEmailFooterText", () => {
    it("falls back to the default when branding is missing", () => {
        expect(resolveEmailFooterText(null)).toBe(DEFAULT_EMAIL_FOOTER_TEXT);
        expect(resolveEmailFooterText(undefined)).toBe(DEFAULT_EMAIL_FOOTER_TEXT);
    });

    it("falls back to the default when the stored value is blank/whitespace", () => {
        expect(resolveEmailFooterText({ emailFooterText: "   " })).toBe(DEFAULT_EMAIL_FOOTER_TEXT);
    });

    it("uses the team's own footer text, trimmed", () => {
        expect(resolveEmailFooterText({ emailFooterText: "  Talk soon - Priya  " })).toBe("Talk soon - Priya");
    });
});

describe("emailService mandatory email footer on send", () => {
    beforeEach(() => {
        vi.clearAllMocks();
        (isSuppressed as Mock).mockResolvedValue(false);
        (prisma.lead.findUnique as Mock).mockResolvedValue(null);
        (prisma.campaign.findUnique as Mock).mockResolvedValue(null);
        (selectMailboxForSend as Mock).mockResolvedValue(null);
        (ensureLegacySmtpMailbox as Mock).mockResolvedValue({ id: "legacy-smtp", status: "CONNECTED", config: smtpConfig });
        (sendViaSMTP as Mock).mockResolvedValue({ success: true, messageId: "smtp-message-1" });
        (prisma.email.create as Mock).mockResolvedValue({ id: "email-1" });
    });

    function sentHtml() {
        return (sendViaSMTP as Mock).mock.calls[0][1].html as string;
    }

    it("renders the default footer line when the team has no custom footer set", async () => {
        (prisma.team.findUnique as Mock).mockResolvedValue({ mailingAddress: null, branding: null });

        await emailService.sendEmail("recipient@example.test", "Subject", "<p>Body</p>", metadata);

        expect(sentHtml()).toContain(DEFAULT_EMAIL_FOOTER_TEXT);
    });

    it("renders the team's own footer text instead of the default", async () => {
        (prisma.team.findUnique as Mock).mockResolvedValue({
            mailingAddress: null,
            branding: { emailFooterText: "Talk soon - Priya" },
        });

        await emailService.sendEmail("recipient@example.test", "Subject", "<p>Body</p>", metadata);

        expect(sentHtml()).toContain("Talk soon - Priya");
        expect(sentHtml()).not.toContain(DEFAULT_EMAIL_FOOTER_TEXT);
    });

    it("uses the app origin for the visible unsubscribe link and the legacy SMTP headers", async () => {
        vi.stubEnv("NEXT_PUBLIC_APP_URL", "https://app.example.test");
        try {
            await emailService.sendEmail("recipient@example.test", "Subject", "<p>Body</p>", metadata);
            const url = "https://app.example.test/api/email/unsubscribe/" + sentEmailData().trackingId;
            expect(sentHtml()).toContain(url);
            expect(sendViaSMTP).toHaveBeenCalledWith(smtpConfig, expect.objectContaining({
                headers: { "List-Unsubscribe": "<" + url + ">", "List-Unsubscribe-Post": "List-Unsubscribe=One-Click" },
            }));
        } finally {
            vi.unstubAllEnvs();
        }
    });

    it("still includes the mandatory unsubscribe instruction alongside the custom footer", async () => {
        (prisma.team.findUnique as Mock).mockResolvedValue({
            mailingAddress: null,
            branding: { emailFooterText: "Talk soon - Priya" },
        });

        await emailService.sendEmail("recipient@example.test", "Subject", "<p>Body</p>", metadata);

        expect(sentHtml()).toContain("UNSUBSCRIBE");
    });

    it("tells the reader they can reply with one line, that we will never spam them, and to forward a misdirected email", async () => {
        (prisma.team.findUnique as Mock).mockResolvedValue({ mailingAddress: null, branding: null });

        await emailService.sendEmail("recipient@example.test", "Subject", "<p>Body</p>", metadata);

        const html = sentHtml();
        expect(html).toMatch(/reply with a one-line email/);
        expect(html).toContain("never spam you");
        expect(html).toContain("forward it to the right person");
    });
});

describe("emailService Resend routing", () => {
    beforeEach(() => {
        vi.clearAllMocks();
        (isSuppressed as Mock).mockResolvedValue(false);
        (prisma.lead.findUnique as Mock).mockResolvedValue(null);
        (prisma.campaign.findUnique as Mock).mockResolvedValue(null);
        (ensureLegacySmtpMailbox as Mock).mockResolvedValue({ id: "legacy-smtp", status: "CONNECTED", config: smtpConfig });
        (sendViaSMTP as Mock).mockResolvedValue({ success: true, messageId: "smtp-message-1" });
        (prisma.email.create as Mock).mockResolvedValue({ id: "email-1" });
        (prisma.connectedMailbox.findFirst as Mock).mockResolvedValue(null);
    });

    it("sends via Resend when the selected mailbox's provider is RESEND, and never touches Gmail or SMTP", async () => {
        (selectMailboxForSend as Mock).mockResolvedValue({ id: "resend-mailbox-1", provider: "RESEND" });
        (sendViaResendMailbox as Mock).mockResolvedValue({
            success: true,
            deliveryProvider: "RESEND",
            mailboxId: "resend-mailbox-1",
            messageId: "resend-message-1",
        });

        await expect(emailService.sendEmail("recipient@example.test", "Subject", "<p>Body</p>", metadata))
            .resolves.toEqual({ success: true, providerId: "resend-message-1", deliveryProvider: "RESEND" });

        expect(sendViaGmailMailbox).not.toHaveBeenCalled();
        expect(ensureLegacySmtpMailbox).not.toHaveBeenCalled();
        expect(sendViaSMTP).not.toHaveBeenCalled();
        expect(sentEmailData()).toEqual(expect.objectContaining({
            deliveryProvider: "RESEND",
            mailboxId: "resend-mailbox-1",
            providerId: "resend-message-1",
        }));
    });

    it("falls back to SMTP when the Resend send fails and fallback is allowed", async () => {
        (selectMailboxForSend as Mock).mockResolvedValue({ id: "resend-mailbox-1", provider: "RESEND" });
        (sendViaResendMailbox as Mock).mockResolvedValue({
            success: false,
            error: "RESEND_SEND_FAILED",
            fallbackAllowed: true,
        });

        await expect(emailService.sendEmail("recipient@example.test", "Subject", "<p>Body</p>", metadata))
            .resolves.toEqual({ success: true, providerId: "smtp-message-1", deliveryProvider: "SMTP" });

        expect(sendViaSMTP).toHaveBeenCalledTimes(1);
        expect(sentEmailData()).toEqual(expect.objectContaining({ deliveryProvider: "SMTP", mailboxId: "legacy-smtp" }));
    });

    it("does not fall back to SMTP when a Resend failure disallows fallback", async () => {
        (selectMailboxForSend as Mock).mockResolvedValue({ id: "resend-mailbox-1", provider: "RESEND" });
        (sendViaResendMailbox as Mock).mockResolvedValue({
            success: false,
            error: "RESEND_SEND_PRE_DISPATCH_FAILED",
            fallbackAllowed: false,
        });

        await expect(emailService.sendEmail("recipient@example.test", "Subject", "<p>Body</p>", metadata))
            .resolves.toEqual({ success: false, error: "RESEND_SEND_PRE_DISPATCH_FAILED" });

        expect(sendViaSMTP).not.toHaveBeenCalled();
        expect(prisma.email.create).not.toHaveBeenCalled();
    });

    it("reports the mailbox whose send Resend did not confirm, so that a retry can use the same one", async () => {
        (selectMailboxForSend as Mock).mockResolvedValue({ id: "resend-mailbox-1", provider: "RESEND" });
        (sendViaResendMailbox as Mock).mockResolvedValue({ success: false, error: "try again", fallbackAllowed: false, unconfirmedMailboxId: "resend-mailbox-1" });

        await expect(emailService.sendEmail("recipient@example.test", "Subject", "<p>Body</p>", metadata))
            .resolves.toEqual({ success: false, error: "try again", unconfirmedMailboxId: "resend-mailbox-1" });
        expect(sendViaSMTP).not.toHaveBeenCalled();
    });

    it("reports a throttle, not a missing SMTP config, when every mailbox is throttled and there is no legacy SMTP", async () => {
        (selectMailboxForSend as Mock).mockResolvedValue(null);
        (mailboxQuotaWaitReason as Mock).mockResolvedValue("Mailbox throttle active until 2026-12-22T10:00:00.000Z.");
        (getSmtpConfig as Mock).mockResolvedValue(null);
        (ensureLegacySmtpMailbox as Mock).mockResolvedValue(null);

        await expect(emailService.sendEmail("recipient@example.test", "Subject", "<p>Body</p>", metadata))
            .resolves.toEqual({ success: false, error: "Mailbox throttle active until 2026-12-22T10:00:00.000Z.", preDispatch: true });
    });

    it("keeps SMTP_CONFIG_UNAVAILABLE when no mailbox is merely waiting", async () => {
        (selectMailboxForSend as Mock).mockResolvedValue(null);
        (mailboxQuotaWaitReason as Mock).mockResolvedValue(null);
        (getSmtpConfig as Mock).mockResolvedValue(null);
        (ensureLegacySmtpMailbox as Mock).mockResolvedValue(null);

        await expect(emailService.sendEmail("recipient@example.test", "Subject", "<p>Body</p>", metadata))
            .resolves.toEqual({ success: false, error: "SMTP_CONFIG_UNAVAILABLE" });
    });

    it("marks the legacy SMTP slot refusal as before-send, so a throttled approved email waits instead of stranding", async () => {
        // selectMailboxForSend skips the throttled mailbox, and the legacy path reserves that same mailbox.
        (selectMailboxForSend as Mock).mockResolvedValue(null);
        (reserveMailboxSend as Mock).mockResolvedValueOnce({ ok: false, code: "THROTTLED", reason: "Mailbox throttle active until 2026-12-22T10:00:00.000Z." });

        await expect(emailService.sendEmail("recipient@example.test", "Subject", "<p>Body</p>", metadata))
            .resolves.toEqual({ success: false, error: "Mailbox throttle active until 2026-12-22T10:00:00.000Z.", preDispatch: true });
        expect(sendViaSMTP).not.toHaveBeenCalled();
    });

    const throttled = "Mailbox throttle active until 2026-12-22T10:00:00.000Z.";

    it.each([
        ["Gmail failed before dispatch", "GMAIL", gmailFailure("GMAIL_SEND_PRE_DISPATCH_FAILED", "PRE_DISPATCH_NO_SEND", true)],
        ["Gmail rejected the message", "GMAIL", gmailFailure("GMAIL_SEND_REJECTED", "EXPLICIT_REJECTION", true)],
        ["Resend rejected the message", "RESEND", { success: false, error: "RESEND_SEND_FAILED: validation_error", fallbackAllowed: true }],
        ["the SMTP mailbox failed before dispatch", "SMTP", { success: false, error: "SMTP_MAILBOX_PRE_DISPATCH_FAILED", fallbackAllowed: true }],
    ])("keeps that refusal marked as before-send when %s", async (_name, provider, outcome) => {
        (selectMailboxForSend as Mock).mockResolvedValue({ id: "mailbox-1", provider });
        const send = { GMAIL: sendViaGmailMailbox, RESEND: sendViaResendMailbox, SMTP: sendViaSmtpMailbox }[provider as "GMAIL"];
        (send as Mock).mockResolvedValue(outcome);
        (reserveMailboxSend as Mock).mockResolvedValueOnce({ ok: false, code: "THROTTLED", reason: throttled });

        await expect(emailService.sendEmail("recipient@example.test", "Subject", "<p>Body</p>", metadata))
            .resolves.toEqual({ success: false, error: throttled, preDispatch: true });
    });

    it("does not mark that refusal as before-send when an earlier SMTP dispatch may have delivered", async () => {
        (selectMailboxForSend as Mock).mockResolvedValue({ id: "smtp-mailbox-1", provider: "SMTP" });
        (sendViaSmtpMailbox as Mock).mockResolvedValue({ success: false, error: "SMTP_MAILBOX_SEND_FAILED", fallbackAllowed: true });
        (reserveMailboxSend as Mock).mockResolvedValueOnce({ ok: false, code: "THROTTLED", reason: throttled });

        await expect(emailService.sendEmail("recipient@example.test", "Subject", "<p>Body</p>", metadata))
            .resolves.toEqual({ success: false, error: throttled });
    });

    const gmailWaiting = { success: false, error: throttled, outcome: "PRE_DISPATCH_NO_SEND", fallbackAllowed: true };

    it("still sends a throttled Gmail mailbox's email through the legacy SMTP sender", async () => {
        (selectMailboxForSend as Mock).mockResolvedValue({ id: "gmail-mailbox-1" });
        (sendViaGmailMailbox as Mock).mockResolvedValue(gmailWaiting);

        await expect(emailService.sendEmail("recipient@example.test", "Subject", "<p>Body</p>", metadata))
            .resolves.toMatchObject({ success: true, deliveryProvider: "SMTP" });
    });

    it.each([
        ["there is no legacy SMTP sender", null],
        ["the legacy SMTP sender is disconnected", { id: "legacy-smtp", status: "DISCONNECTED", config: smtpConfig }],
    ])("reports the Gmail wait, as before-send, when %s", async (_name, legacy) => {
        (selectMailboxForSend as Mock).mockResolvedValue({ id: "gmail-mailbox-1" });
        (sendViaGmailMailbox as Mock).mockResolvedValue(gmailWaiting);
        (ensureLegacySmtpMailbox as Mock).mockResolvedValue(legacy);

        await expect(emailService.sendEmail("recipient@example.test", "Subject", "<p>Body</p>", metadata))
            .resolves.toEqual({ success: false, error: throttled, preDispatch: true });
    });

    const dailyLimit = "Daily send limit reached for sender@example.test.";

    it.each([
        ["disconnected", { id: "legacy-smtp", status: "DISCONNECTED", config: smtpConfig }],
        ["on hold", { id: "legacy-smtp", status: "CONNECTED", config: smtpConfig, metadata: { reputation: { sendingHold: { reason: "bounces" } } } }],
    ])("reports the mailbox wait when selection skipped every mailbox and legacy SMTP is %s", async (_name, legacy) => {
        (selectMailboxForSend as Mock).mockResolvedValue(null); // real selection never returns a throttled mailbox
        (ensureLegacySmtpMailbox as Mock).mockResolvedValue(legacy);
        (mailboxQuotaWaitReason as Mock).mockResolvedValueOnce(throttled);

        await expect(emailService.sendEmail("recipient@example.test", "Subject", "<p>Body</p>", metadata))
            .resolves.toEqual({ success: false, error: throttled, preDispatch: true });
    });

    it("reports the soonest mailbox wait, not legacy SMTP's daily limit, when selection skipped every mailbox", async () => {
        (selectMailboxForSend as Mock).mockResolvedValue(null); // real selection never returns a throttled mailbox
        (reserveMailboxSend as Mock).mockResolvedValueOnce({ ok: false, code: "DAILY_LIMIT", reason: dailyLimit });
        (mailboxQuotaWaitReason as Mock).mockResolvedValueOnce(throttled);

        await expect(emailService.sendEmail("recipient@example.test", "Subject", "<p>Body</p>", metadata))
            .resolves.toEqual({ success: false, error: throttled, preDispatch: true });
    });

    it.each([
        ["Gmail is free sooner", throttled, dailyLimit, throttled],
        ["legacy SMTP is free sooner", dailyLimit, throttled, throttled],
        ["both are throttled and legacy SMTP is first", "Mailbox throttle active until 2026-12-22T12:00:00.000Z.", throttled, throttled],
    ])("reports the sooner of the two waits when %s", async (_name, gmailReason, legacyReason, expected) => {
        (selectMailboxForSend as Mock).mockResolvedValue({ id: "gmail-mailbox-1" });
        (sendViaGmailMailbox as Mock).mockResolvedValue({ ...gmailWaiting, error: gmailReason });
        (reserveMailboxSend as Mock).mockResolvedValueOnce({ ok: false, reason: legacyReason });

        await expect(emailService.sendEmail("recipient@example.test", "Subject", "<p>Body</p>", metadata))
            .resolves.toEqual({ success: false, error: expected, preDispatch: true });
    });

    it("does not report a Gmail wait once the legacy SMTP dispatch itself failed", async () => {
        (selectMailboxForSend as Mock).mockResolvedValue({ id: "gmail-mailbox-1" });
        (sendViaGmailMailbox as Mock).mockResolvedValue(gmailWaiting);
        (sendViaSMTP as Mock).mockResolvedValue({ success: false, error: "boom" });

        await expect(emailService.sendEmail("recipient@example.test", "Subject", "<p>Body</p>", metadata))
            .resolves.toEqual({ success: false, error: "SMTP_SEND_FAILED" });
    });

    it("marks a throttle refusal as raised before any provider was called", async () => {
        (selectMailboxForSend as Mock).mockResolvedValue({ id: "resend-mailbox-1", provider: "RESEND" });
        (sendViaResendMailbox as Mock).mockResolvedValue({
            success: false,
            error: "Mailbox throttle active until 2026-12-22T10:00:00.000Z.",
            code: "THROTTLED",
            fallbackAllowed: false,
        });

        await expect(emailService.sendEmail("recipient@example.test", "Subject", "<p>Body</p>", metadata))
            .resolves.toEqual({ success: false, error: "Mailbox throttle active until 2026-12-22T10:00:00.000Z.", preDispatch: true });
    });
});

describe("emailService explicit mailboxId (drip-sequence sender assignment)", () => {
    beforeEach(() => {
        vi.clearAllMocks();
        (isSuppressed as Mock).mockResolvedValue(false);
        (prisma.lead.findUnique as Mock).mockResolvedValue(null);
        (prisma.campaign.findUnique as Mock).mockResolvedValue(null);
        (ensureLegacySmtpMailbox as Mock).mockResolvedValue({ id: "legacy-smtp", status: "CONNECTED", config: smtpConfig });
        (sendViaSMTP as Mock).mockResolvedValue({ success: true, messageId: "smtp-message-1" });
        (prisma.email.create as Mock).mockResolvedValue({ id: "email-1" });
    });

    it("sends through the exact mailbox a sequence run assigned, via Resend, without consulting selectMailboxForSend's rotation", async () => {
        (prisma.connectedMailbox.findFirst as Mock).mockResolvedValue({ id: "resend-mailbox-1", provider: "RESEND" });
        (sendViaResendMailbox as Mock).mockResolvedValue({
            success: true,
            deliveryProvider: "RESEND",
            mailboxId: "resend-mailbox-1",
            messageId: "resend-message-1",
        });

        await expect(emailService.sendEmail("recipient@example.test", "Subject", "<p>Body</p>", {
            ...metadata,
            mailboxId: "resend-mailbox-1",
        })).resolves.toEqual({ success: true, providerId: "resend-message-1", deliveryProvider: "RESEND" });

        expect(prisma.connectedMailbox.findFirst).toHaveBeenCalledWith({
            where: { id: "resend-mailbox-1", teamId: "team-1", status: "CONNECTED" },
        });
        expect(selectMailboxForSend).not.toHaveBeenCalled();
        expect(sendViaResendMailbox).toHaveBeenCalledWith(expect.objectContaining({ mailboxId: "resend-mailbox-1" }));
    });

    it("sends through the exact assigned mailbox via Gmail when its provider isn't Resend", async () => {
        (prisma.connectedMailbox.findFirst as Mock).mockResolvedValue({ id: "gmail-mailbox-1", provider: "GOOGLE_WORKSPACE" });
        (sendViaGmailMailbox as Mock).mockResolvedValue({
            success: true,
            deliveryProvider: "GMAIL_API",
            mailboxId: "gmail-mailbox-1",
            messageId: "gmail-message-1",
        });

        await expect(emailService.sendEmail("recipient@example.test", "Subject", "<p>Body</p>", {
            ...metadata,
            mailboxId: "gmail-mailbox-1",
        })).resolves.toEqual({ success: true, providerId: "gmail-message-1", deliveryProvider: "GMAIL_API" });

        expect(selectMailboxForSend).not.toHaveBeenCalled();
        expect(sendViaGmailMailbox).toHaveBeenCalledWith(expect.objectContaining({ mailboxId: "gmail-mailbox-1" }));
    });

    it("falls back to SMTP when the assigned mailbox id no longer resolves to a connected mailbox", async () => {
        (prisma.connectedMailbox.findFirst as Mock).mockResolvedValue(null);

        await expect(emailService.sendEmail("recipient@example.test", "Subject", "<p>Body</p>", {
            ...metadata,
            mailboxId: "stale-mailbox-1",
        })).resolves.toEqual({ success: true, providerId: "smtp-message-1", deliveryProvider: "SMTP" });

        expect(sendViaGmailMailbox).not.toHaveBeenCalled();
        expect(sendViaResendMailbox).not.toHaveBeenCalled();
        expect(sendViaSMTP).toHaveBeenCalledTimes(1);
    });

    describe("a retry of an email Resend may have sent (resendOnly)", () => {
        const retry = () => emailService.sendEmail("recipient@example.test", "Subject", "<p>Body</p>", {
            ...metadata, mailboxId: "resend-mailbox-1", trackingId: "run-1", resendOnly: true,
        });

        it("does not go out over SMTP when Resend refuses the retry", async () => {
            (prisma.connectedMailbox.findFirst as Mock).mockResolvedValue({ id: "resend-mailbox-1", provider: "RESEND" });
            (sendViaResendMailbox as Mock).mockResolvedValue({ success: false, error: "temporary Resend error (rate_limit_exceeded), try again", fallbackAllowed: true });

            await expect(retry()).resolves.toEqual({ success: false, error: "temporary Resend error (rate_limit_exceeded), try again" });
            expect(sendViaSMTP).not.toHaveBeenCalled();
        });

        it("does not go out at all when the mailbox is gone or now uses another provider", async () => {
            (prisma.connectedMailbox.findFirst as Mock).mockResolvedValue(null);

            await expect(retry()).resolves.toEqual({ success: false, error: "Mailbox is not connected." });
            expect(prisma.connectedMailbox.findFirst).toHaveBeenCalledWith({
                where: { id: "resend-mailbox-1", teamId: "team-1", status: "CONNECTED", provider: "RESEND" },
            });
            expect(sendViaResendMailbox).not.toHaveBeenCalled();
            expect(sendViaSMTP).not.toHaveBeenCalled();
        });

        it("sends the same content each time, because Resend refuses a known key with other content", async () => {
            vi.stubEnv("NEXT_PUBLIC_APP_URL", "https://app.test");
            (prisma.connectedMailbox.findFirst as Mock).mockResolvedValue({ id: "resend-mailbox-1", provider: "RESEND" });
            (sendViaResendMailbox as Mock).mockResolvedValue({ success: false, error: "try again", fallbackAllowed: false });

            await retry();
            await retry();

            const [[first], [second]] = (sendViaResendMailbox as Mock).mock.calls as [[any], [any]];
            expect(first.unsubscribeUrl).toBe("https://app.test/api/email/unsubscribe/run-1");
            expect(second).toEqual(first);
        });
    });
});

describe("emailService SMTP-mailbox routing (ConnectedMailbox provider SMTP)", () => {
    beforeEach(() => {
        vi.clearAllMocks();
        (isSuppressed as Mock).mockResolvedValue(false);
        (prisma.lead.findUnique as Mock).mockResolvedValue(null);
        (prisma.campaign.findUnique as Mock).mockResolvedValue(null);
        (ensureLegacySmtpMailbox as Mock).mockResolvedValue({ id: "legacy-smtp", status: "CONNECTED", config: smtpConfig });
        (sendViaSMTP as Mock).mockResolvedValue({ success: true, messageId: "smtp-message-1" });
        (prisma.email.create as Mock).mockResolvedValue({ id: "email-1" });
    });

    it("sends via the mailbox's own credentials when the selected mailbox's provider is SMTP, and persists its mailboxId", async () => {
        (selectMailboxForSend as Mock).mockResolvedValue({ id: "smtp-mailbox-1", provider: "SMTP" });
        (sendViaSmtpMailbox as Mock).mockResolvedValue({
            success: true,
            deliveryProvider: "SMTP",
            mailboxId: "smtp-mailbox-1",
            messageId: "mailbox-message-1",
        });

        await expect(emailService.sendEmail("recipient@example.test", "Subject", "<p>Body</p>", metadata))
            .resolves.toEqual({ success: true, providerId: "mailbox-message-1", deliveryProvider: "SMTP" });

        expect(sendViaGmailMailbox).not.toHaveBeenCalled();
        expect(ensureLegacySmtpMailbox).not.toHaveBeenCalled();
        expect(sendViaSMTP).not.toHaveBeenCalled();
        expect(sentEmailData()).toEqual(expect.objectContaining({
            deliveryProvider: "SMTP",
            mailboxId: "smtp-mailbox-1",
            providerId: "mailbox-message-1",
        }));
    });

    it("passes the same one-click URL in the connected SMTP headers and footer", async () => {
        vi.stubEnv("NEXT_PUBLIC_APP_URL", "https://app.example.test");
        try {
            (selectMailboxForSend as Mock).mockResolvedValue({ id: "smtp-mailbox-1", provider: "SMTP" });
            (sendViaSmtpMailbox as Mock).mockResolvedValue({ success: true, deliveryProvider: "SMTP", mailboxId: "smtp-mailbox-1" });
            await emailService.sendEmail("recipient@example.test", "Subject", "<p>Body</p>", metadata);
            const url = "https://app.example.test/api/email/unsubscribe/" + sentEmailData().trackingId;
            expect(sendViaSmtpMailbox).toHaveBeenCalledWith(expect.objectContaining({
                html: expect.stringContaining(url),
                headers: { "List-Unsubscribe": "<" + url + ">", "List-Unsubscribe-Post": "List-Unsubscribe=One-Click" },
            }));
        } finally {
            vi.unstubAllEnvs();
        }
    });

    it("falls back to the legacy per-team SMTP config when the mailbox send fails", async () => {
        (selectMailboxForSend as Mock).mockResolvedValue({ id: "smtp-mailbox-1", provider: "SMTP" });
        (sendViaSmtpMailbox as Mock).mockResolvedValue({
            success: false,
            error: "SMTP_MAILBOX_SEND_FAILED",
            fallbackAllowed: true,
        });

        await expect(emailService.sendEmail("recipient@example.test", "Subject", "<p>Body</p>", metadata))
            .resolves.toEqual({ success: true, providerId: "smtp-message-1", deliveryProvider: "SMTP" });

        expect(sendViaSMTP).toHaveBeenCalledTimes(1);
        expect(sentEmailData()).toEqual(expect.objectContaining({ deliveryProvider: "SMTP", mailboxId: "legacy-smtp" }));
    });

    it("sends through the exact assigned SMTP mailbox without consulting selectMailboxForSend", async () => {
        (prisma.connectedMailbox.findFirst as Mock).mockResolvedValue({ id: "smtp-mailbox-1", provider: "SMTP" });
        (sendViaSmtpMailbox as Mock).mockResolvedValue({
            success: true,
            deliveryProvider: "SMTP",
            mailboxId: "smtp-mailbox-1",
            messageId: "mailbox-message-1",
        });

        await expect(emailService.sendEmail("recipient@example.test", "Subject", "<p>Body</p>", {
            ...metadata,
            mailboxId: "smtp-mailbox-1",
        })).resolves.toEqual({ success: true, providerId: "mailbox-message-1", deliveryProvider: "SMTP" });

        expect(selectMailboxForSend).not.toHaveBeenCalled();
        expect(sendViaSmtpMailbox).toHaveBeenCalledWith(expect.objectContaining({ mailboxId: "smtp-mailbox-1" }));
    });
});

describe("emailService DPDP send gate", () => {
    beforeEach(() => {
        vi.clearAllMocks();
        (checkSendGate as Mock).mockResolvedValue({ allowed: true });
        (isSuppressed as Mock).mockResolvedValue(false);
        (prisma.lead.findUnique as Mock).mockResolvedValue({ status: "NEW", teamId: metadata.teamId });
        (prisma.campaign.findUnique as Mock).mockResolvedValue(null);
        (selectMailboxForSend as Mock).mockResolvedValue(null);
        (ensureLegacySmtpMailbox as Mock).mockResolvedValue({ id: "legacy-smtp", status: "CONNECTED", config: smtpConfig });
        (sendViaSMTP as Mock).mockResolvedValue({ success: true, messageId: "smtp-message-1" });
        (prisma.email.create as Mock).mockResolvedValue({ id: "email-1" });
    });

    it("does not send to a lead the gate blocks, and says why", async () => {
        (checkSendGate as Mock).mockResolvedValue({ allowed: false, reason: "No consent or proven public source" });

        await expect(emailService.sendEmail("recipient@example.test", "Subject", "<p>Body</p>", metadata))
            .resolves.toEqual({ success: false, error: "No consent or proven public source" });
        expect(checkSendGate).toHaveBeenCalledWith({ leadId: "lead-1", teamId: "team-1", channel: "EMAIL" });
        expect(sendViaGmailMailbox).not.toHaveBeenCalled();
        expect(sendViaSMTP).not.toHaveBeenCalled();
        expect(prisma.email.create).not.toHaveBeenCalled();
    });

    it("sends when the gate allows it", async () => {
        const result = await emailService.sendEmail("recipient@example.test", "Subject", "<p>Body</p>", metadata);

        expect(result.success).toBe(true);
        expect(sendViaSMTP).toHaveBeenCalled();
    });

    it("does not consult the gate for a send with no lead or no team", async () => {
        await emailService.sendEmail("recipient@example.test", "Subject", "<p>Body</p>", { teamId: "team-1" });
        await emailService.sendEmail("recipient@example.test", "Subject", "<p>Body</p>", { leadId: "lead-1" });

        expect(checkSendGate).not.toHaveBeenCalled();
    });
});
