import { createHash } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { mockPrisma, referralsEnabled } = vi.hoisted(() => ({
    mockPrisma: {
        partner: { findUnique: vi.fn() },
        verificationToken: { deleteMany: vi.fn(), create: vi.fn(), findUnique: vi.fn() },
    },
    referralsEnabled: vi.fn(),
}));
vi.mock("@/lib/db", () => ({ prisma: mockPrisma }));
vi.mock("@/lib/referrals", () => ({ referralsEnabled }));
vi.mock("@/lib/email/smtpClient", () => ({ sendViaSMTP: vi.fn() }));

import {
    consumePartnerLoginToken,
    createPartnerLoginToken,
    currentPartner,
    readPartnerSession,
    signPartnerSession,
} from "@/lib/partnerPortal";

const NOW = new Date("2026-12-01T00:00:00Z");
const sha = (value: string) => createHash("sha256").update(value).digest("hex");

beforeEach(() => {
    vi.clearAllMocks();
    process.env["NEXTAUTH_SECRET"] = "test-secret-for-partner-sessions";
    referralsEnabled.mockResolvedValue(true);
    mockPrisma.partner.findUnique.mockResolvedValue({ id: "partner-1", name: "Agency", status: "approved" });
});

describe("partner sessions", () => {
    it("round-trips until it expires after 7 days", () => {
        const cookie = signPartnerSession("partner-1", NOW)!;
        expect(readPartnerSession(cookie, NOW)).toBe("partner-1");
        expect(readPartnerSession(cookie, new Date(NOW.getTime() + 7 * 24 * 60 * 60 * 1000 + 1))).toBeNull();
    });

    it("rejects a changed partner id, another secret and junk", () => {
        const cookie = signPartnerSession("partner-1", NOW)!;
        const [, expires, sig] = cookie.split(".");
        expect(readPartnerSession(`partner-2.${expires}.${sig}`, NOW)).toBeNull();
        expect(readPartnerSession("junk", NOW)).toBeNull();
        process.env["NEXTAUTH_SECRET"] = "another-secret";
        expect(readPartnerSession(cookie, NOW)).toBeNull();
    });

    it("signs the partner out once suspended or once the switch is off", async () => {
        const cookie = signPartnerSession("partner-1", NOW);
        expect(await currentPartner(cookie, NOW)).toMatchObject({ id: "partner-1" });
        mockPrisma.partner.findUnique.mockResolvedValue({ id: "partner-1", name: "Agency", status: "suspended" });
        expect(await currentPartner(cookie, NOW)).toBeNull();
        referralsEnabled.mockResolvedValue(false);
        expect(await currentPartner(cookie, NOW)).toBeNull();
    });
});

describe("partner login links", () => {
    it("stores only a hash, replaces earlier links and expires in 15 minutes", async () => {
        const token = await createPartnerLoginToken("partner-1", NOW);
        expect(mockPrisma.verificationToken.deleteMany).toHaveBeenCalledWith({ where: { identifier: "partner-login:partner-1" } });
        const data = mockPrisma.verificationToken.create.mock.calls[0][0].data;
        expect(data.token).toBe(sha(token));
        expect(data.token).not.toContain(token);
        expect(data.expires.getTime() - NOW.getTime()).toBe(15 * 60 * 1000);
    });

    it("signs in once with a good link", async () => {
        mockPrisma.verificationToken.findUnique.mockResolvedValue({ identifier: "partner-login:partner-1" });
        mockPrisma.verificationToken.deleteMany.mockResolvedValue({ count: 1 });
        expect(await consumePartnerLoginToken("raw-token", NOW)).toBe("partner-1");
        expect(mockPrisma.verificationToken.deleteMany).toHaveBeenCalledWith({ where: { token: sha("raw-token"), expires: { gt: NOW } } });
    });

    it("refuses a used or expired link", async () => {
        mockPrisma.verificationToken.findUnique.mockResolvedValue({ identifier: "partner-login:partner-1" });
        mockPrisma.verificationToken.deleteMany.mockResolvedValue({ count: 0 });
        expect(await consumePartnerLoginToken("raw-token", NOW)).toBeNull();
    });

    it("refuses another kind of token without using it up", async () => {
        mockPrisma.verificationToken.findUnique.mockResolvedValue({ identifier: "someone@example.com" });
        expect(await consumePartnerLoginToken("raw-token", NOW)).toBeNull();
        expect(mockPrisma.verificationToken.deleteMany).not.toHaveBeenCalled();
    });

    it("refuses a link whose partner was suspended after it was sent", async () => {
        mockPrisma.verificationToken.findUnique.mockResolvedValue({ identifier: "partner-login:partner-1" });
        mockPrisma.verificationToken.deleteMany.mockResolvedValue({ count: 1 });
        mockPrisma.partner.findUnique.mockResolvedValue({ status: "suspended" });
        expect(await consumePartnerLoginToken("raw-token", NOW)).toBeNull();
    });

    it("refuses any link while the switch is off", async () => {
        mockPrisma.verificationToken.findUnique.mockResolvedValue({ identifier: "partner-login:partner-1" });
        mockPrisma.verificationToken.deleteMany.mockResolvedValue({ count: 1 });
        referralsEnabled.mockResolvedValue(false);
        expect(await consumePartnerLoginToken("raw-token", NOW)).toBeNull();
    });

    it("ignores a missing token", async () => {
        expect(await consumePartnerLoginToken(undefined, NOW)).toBeNull();
        expect(mockPrisma.verificationToken.findUnique).not.toHaveBeenCalled();
    });
});
