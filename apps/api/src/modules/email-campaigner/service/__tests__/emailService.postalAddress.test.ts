import { beforeEach, describe, expect, it, Mock, vi, beforeAll, afterAll, afterEach } from "vitest";

// These tests cover the guarded behavior, which is off unless the flag is set.
beforeEach(() => { vi.stubEnv("MAILBOX_REPUTATION_GUARD", "true"); });
afterEach(() => { vi.unstubAllEnvs(); });
import { emailService } from "../emailService";
import { prisma } from "@/lib/db";
import { sendViaSMTP } from "@/lib/email/smtpClient";
import { ensureLegacySmtpMailbox } from "../smtpConfigService";
import { isSuppressed, selectMailboxForSend } from "../googleMailboxService";

const { mockPrisma } = vi.hoisted(() => ({
    mockPrisma: {
        lead: { findUnique: vi.fn() },
        campaign: { findUnique: vi.fn() },
        email: { create: vi.fn(), count: vi.fn() },
        team: { findUnique: vi.fn() },
        connectedMailbox: { findFirst: vi.fn() },
        campaignAttachment: { findMany: vi.fn().mockResolvedValue([]) },
    },
}));

vi.mock("@/lib/db", () => ({ prisma: mockPrisma }));
vi.mock("@/lib/email/smtpClient", () => ({ sendViaSMTP: vi.fn() }));
vi.mock("../smtpConfigService", () => ({ ensureLegacySmtpMailbox: vi.fn(), sendViaSmtpMailbox: vi.fn() }));
vi.mock("../googleMailboxService", () => ({
    isSuppressed: vi.fn(),
    selectMailboxForSend: vi.fn(),
    reserveMailboxSend: vi.fn().mockResolvedValue({ ok: true }),
    releaseMailboxSend: vi.fn(),
    sendViaGmailMailbox: vi.fn(),
    signTrackedUrl: vi.fn(() => "sig"),
}));
vi.mock("../resendMailboxService", () => ({ sendViaResendMailbox: vi.fn() }));

const metadata = { teamId: "team-1", userId: "user-1", leadId: "lead-1", campaignId: "campaign-1" };
const READY_BRANDING = { privacyContactEmail: "privacy@acme.example", firstTouchNoticeText: "You are receiving this because your company was listed as a logistics supplier." };

function team(over: Record<string, unknown> = {}) {
    return { name: "Acme Sales", mailingAddress: "1 Main St", branding: READY_BRANDING, sendSafety: { REQUIRE_POSTAL_ADDRESS: true }, ...over };
}

describe("emailService - postal address required (team flag REQUIRE_POSTAL_ADDRESS)", () => {
    beforeEach(() => {
        vi.clearAllMocks();
        (isSuppressed as Mock).mockResolvedValue(false);
        (selectMailboxForSend as Mock).mockResolvedValue(null);
        (prisma.campaign.findUnique as Mock).mockResolvedValue(null);
        (ensureLegacySmtpMailbox as Mock).mockResolvedValue({
            id: "legacy-smtp", status: "CONNECTED",
            config: { host: "h", port: 587, secure: false, user: "u", password: "p", fromName: "S", fromEmail: "s@example.test" },
        });
        (sendViaSMTP as Mock).mockResolvedValue({ success: true, messageId: "m1" });
        (prisma.email.create as Mock).mockResolvedValue({ id: "e1" });
        (prisma.email.count as Mock).mockResolvedValue(0);
        (prisma.lead.findUnique as Mock).mockResolvedValue({ status: "NEW", teamId: "team-1", source: "website" });
    });

    const send = (meta: Record<string, unknown> = metadata) => emailService.sendEmail("lead@example.com", "Hello", "<p>Hi there</p>", meta as any);

    it.each([null, "", "   "])("holds a marketing send when the address is %j", async (mailingAddress) => {
        (prisma.team.findUnique as Mock).mockResolvedValue(team({ mailingAddress }));

        const res = await send();

        expect(res).toMatchObject({ success: false, error: "POSTAL_ADDRESS_NOT_SET", preDispatch: true });
        expect(sendViaSMTP).not.toHaveBeenCalled();
    });

    it("sends when the address is set", async () => {
        (prisma.team.findUnique as Mock).mockResolvedValue(team());

        expect((await send()).success).toBe(true);
    });

    it("sends as before when the flag is off", async () => {
        (prisma.team.findUnique as Mock).mockResolvedValue(team({ mailingAddress: null, sendSafety: {} }));

        expect((await send()).success).toBe(true);
    });

    it("never holds transactional mail", async () => {
        (prisma.team.findUnique as Mock).mockResolvedValue(team({ mailingAddress: null }));

        expect((await send({ ...metadata, transactional: true })).success).toBe(true);
    });
});
