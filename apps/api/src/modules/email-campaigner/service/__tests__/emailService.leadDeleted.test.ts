import { beforeEach, describe, expect, it, Mock, vi } from "vitest";
import { emailService } from "../emailService";
import { sendViaSMTP } from "@/lib/email/smtpClient";
import { getSmtpConfig } from "../smtpConfigService";
import { isSuppressed, selectMailboxForSend } from "../googleMailboxService";

const { db } = vi.hoisted(() => {
    const db = {
        lead: { findUnique: vi.fn() },
        campaign: { findUnique: vi.fn() },
        email: { create: vi.fn(), count: vi.fn() },
        emailEvent: { createMany: vi.fn() },
        team: { findUnique: vi.fn() },
        connectedMailbox: { findFirst: vi.fn() },
        campaignAttachment: { findMany: vi.fn().mockResolvedValue([]) },
        $transaction: vi.fn(async (run: (tx: any) => unknown) => run(db)),
    };
    return { db };
});

vi.mock("@/lib/db", () => ({ prisma: db }));
vi.mock("@/lib/email/smtpClient", () => ({ sendViaSMTP: vi.fn() }));
vi.mock("../smtpConfigService", () => ({ ensureLegacySmtpMailbox: vi.fn(), getSmtpConfig: vi.fn(), sendViaSmtpMailbox: vi.fn() }));
vi.mock("../googleMailboxService", () => ({
    isSuppressed: vi.fn(),
    selectMailboxForSend: vi.fn(),
    reserveMailboxSend: vi.fn(),
    releaseMailboxSend: vi.fn(),
    sendViaGmailMailbox: vi.fn(),
    signTrackedUrl: vi.fn(() => "sig"),
}));
vi.mock("../resendMailboxService", () => ({ sendViaResendMailbox: vi.fn() }));

const metadata = { teamId: "team-1", userId: "user-1", leadId: "lead-1", campaignId: "campaign-1" };
const send = () => emailService.sendEmail("Lead@Example.com", "Hello Sam", "<p>Hi Sam</p>", metadata);
const foreignKey = Object.assign(new Error("Foreign key constraint failed"), { code: "P2003" });

describe("emailService - the lead is deleted while the provider has the message", () => {
    beforeEach(() => {
        vi.clearAllMocks();
        (isSuppressed as Mock).mockResolvedValue(false);
        (selectMailboxForSend as Mock).mockResolvedValue(null);
        db.campaign.findUnique.mockResolvedValue(null);
        db.team.findUnique.mockResolvedValue({ name: "Acme", mailingAddress: "1 Main St" });
        db.lead.findUnique.mockResolvedValue({ status: "NEW", teamId: "team-1", source: "landing_page" });
        (getSmtpConfig as Mock).mockResolvedValue({ host: "h", port: 587, secure: false, user: "u", password: "p", fromName: "S", fromEmail: "s@example.test" });
        // The lead is there until the message has gone out.
        (sendViaSMTP as Mock).mockImplementation(async () => {
            db.lead.findUnique.mockResolvedValue(null);
            return { success: true, messageId: "m1" };
        });
        db.email.create.mockImplementation(async ({ data }: any) => {
            if (data.leadId) throw foreignKey;
            return { id: "e1", ...data };
        });
    });

    it("keeps the send without the lead or its content, with a working unsubscribe token", async () => {
        await expect(send()).resolves.toMatchObject({ success: true });

        const kept = db.email.create.mock.calls[1]![0].data;
        expect(kept).toMatchObject({ leadId: null, subject: "", body: "", status: "sent", campaignId: "campaign-1", providerId: "m1" });
        expect(db.emailEvent.createMany.mock.calls[0]![0].data).toMatchObject([
            { teamId: "team-1", type: "UNSUBSCRIBE_TOKEN", providerMessageId: kept.trackingId, payload: { recipient: "lead@example.com" } },
        ]);
    });

    it("still fails on a foreign key error while the lead exists", async () => {
        (sendViaSMTP as Mock).mockResolvedValue({ success: true, messageId: "m1" });

        await expect(send()).rejects.toThrow("Foreign key");
    });
});
