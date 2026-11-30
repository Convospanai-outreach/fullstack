import { beforeEach, describe, expect, it, vi } from "vitest";

const { mockPrisma } = vi.hoisted(() => ({
    mockPrisma: {
        featureFlag: { findUnique: vi.fn() },
        partnerLink: { findUnique: vi.fn() },
        referralClick: { create: vi.fn(), findUnique: vi.fn() },
    },
}));
vi.mock("@/lib/db", () => ({ prisma: mockPrisma }));

import {
    bindTeamReferral,
    liveReferralClickId,
    readReferralToken,
    recordReferralClick,
    referralTokenFromCookies,
    sharedCookieDomain,
    signReferralToken,
    usableReferralClickId,
} from "@/lib/referrals";

const NOW = new Date("2026-12-01T00:00:00Z");
const LATER = new Date("2027-01-01T00:00:00Z");

function click(overrides: Record<string, unknown> = {}) {
    return {
        id: "click-1",
        linkId: "link-1",
        expiresAt: LATER,
        referral: null,
        link: { status: "active", partner: { status: "approved", email: "partner@agency.com" } },
        ...overrides,
    };
}

beforeEach(() => {
    vi.clearAllMocks();
    process.env["NEXTAUTH_SECRET"] = "test-secret-for-referral-tokens";
});

describe("referral tokens", () => {
    it("round-trips a click id until it expires", () => {
        const token = signReferralToken("click-1", LATER)!;
        expect(readReferralToken(token, NOW)).toBe("click-1");
        expect(readReferralToken(token, new Date(LATER.getTime() + 1))).toBeNull();
    });

    it("rejects a changed click id, a changed expiry and junk", () => {
        const token = signReferralToken("click-1", LATER)!;
        const [, expires, sig] = token.split(".");
        expect(readReferralToken(`click-2.${expires}.${sig}`, NOW)).toBeNull();
        expect(readReferralToken(`click-1.${LATER.getTime() + 1000}.${sig}`, NOW)).toBeNull();
        expect(readReferralToken("not-a-token", NOW)).toBeNull();
        expect(readReferralToken(undefined, NOW)).toBeNull();
    });

    it("rejects tokens signed with another secret", () => {
        const token = signReferralToken("click-1", LATER)!;
        process.env["NEXTAUTH_SECRET"] = "a-different-secret";
        expect(readReferralToken(token, NOW)).toBeNull();
    });
});

describe("recordReferralClick", () => {
    it("records a click on an active link of an approved partner", async () => {
        mockPrisma.partnerLink.findUnique.mockResolvedValue({ id: "link-1", status: "active", partner: { status: "approved" } });
        mockPrisma.referralClick.create.mockResolvedValue({ id: "click-9" });
        const token = await recordReferralClick("abcdef123456", NOW);
        expect(readReferralToken(token, NOW)).toBe("click-9");
        const expiresAt = mockPrisma.referralClick.create.mock.calls[0][0].data.expiresAt as Date;
        expect(expiresAt.getTime() - NOW.getTime()).toBe(60 * 24 * 60 * 60 * 1000);
    });

    it.each([
        ["revoked link", { id: "link-1", status: "revoked", partner: { status: "approved" } }],
        ["suspended partner", { id: "link-1", status: "active", partner: { status: "suspended" } }],
        ["unknown code", null],
    ])("records nothing for a %s", async (_name, link) => {
        mockPrisma.partnerLink.findUnique.mockResolvedValue(link);
        expect(await recordReferralClick("abcdef123456", NOW)).toBeNull();
        expect(mockPrisma.referralClick.create).not.toHaveBeenCalled();
    });

    it("does not look up malformed codes", async () => {
        expect(await recordReferralClick("../x", NOW)).toBeNull();
        expect(mockPrisma.partnerLink.findUnique).not.toHaveBeenCalled();
    });
});

describe("usableReferralClickId", () => {
    it("is null while the switch is off", async () => {
        mockPrisma.featureFlag.findUnique.mockResolvedValue({ isEnabled: false });
        const token = signReferralToken("click-1", LATER);
        expect(await usableReferralClickId(token, "new@person.com", NOW)).toBeNull();
        expect(mockPrisma.referralClick.findUnique).not.toHaveBeenCalled();
    });

    it("returns the click for a new person and not for the partner", async () => {
        mockPrisma.featureFlag.findUnique.mockResolvedValue({ isEnabled: true });
        mockPrisma.referralClick.findUnique.mockResolvedValue(click());
        const token = signReferralToken("click-1", LATER);
        expect(await usableReferralClickId(token, "new@person.com", NOW)).toBe("click-1");
        expect(await usableReferralClickId(token, "Partner+test@Agency.com", NOW)).toBeNull();
    });
});

describe("liveReferralClickId", () => {
    it("keeps a click that can still credit someone", async () => {
        mockPrisma.referralClick.findUnique.mockResolvedValue(click());
        expect(await liveReferralClickId(signReferralToken("click-1", LATER), NOW)).toBe("click-1");
    });

    it.each([
        ["a click already credited", click({ referral: { id: "ref-1" } })],
        ["a revoked link", click({ link: { status: "revoked", partner: { status: "approved", email: "partner@agency.com" } } })],
        ["a suspended partner", click({ link: { status: "active", partner: { status: "suspended", email: "partner@agency.com" } } })],
        ["a missing click", null],
    ])("drops %s so a later link can count", async (_name, found) => {
        mockPrisma.referralClick.findUnique.mockResolvedValue(found);
        expect(await liveReferralClickId(signReferralToken("click-1", LATER), NOW)).toBeNull();
    });

    it("does not look up a bad token", async () => {
        expect(await liveReferralClickId("junk", NOW)).toBeNull();
        expect(mockPrisma.referralClick.findUnique).not.toHaveBeenCalled();
    });
});

describe("bindTeamReferral", () => {
    const tx = () => ({
        referralClick: { findUnique: vi.fn() },
        teamReferral: { createMany: vi.fn().mockResolvedValue({ count: 1 }) },
    });
    const input = { clickId: "click-1", teamId: "team-1", userId: "user-1", email: "new@person.com" };

    it("credits the new team once, skipping a click already credited", async () => {
        const t = tx();
        t.referralClick.findUnique.mockResolvedValue(click());
        expect(await bindTeamReferral(t, input, NOW)).toBe(true);
        expect(t.teamReferral.createMany).toHaveBeenCalledWith({
            data: [{ teamId: "team-1", userId: "user-1", linkId: "link-1", clickId: "click-1" }],
            skipDuplicates: true,
        });
    });

    it.each([
        ["no click", null],
        ["an expired click", click({ expiresAt: new Date("2026-11-01T00:00:00Z") })],
        ["a click already credited", click({ referral: { id: "ref-1" } })],
        ["a revoked link", click({ link: { status: "revoked", partner: { status: "approved", email: "partner@agency.com" } } })],
        ["a suspended partner", click({ link: { status: "active", partner: { status: "suspended", email: "partner@agency.com" } } })],
        ["the partner's own email", click({ link: { status: "active", partner: { status: "approved", email: "NEW@person.com" } } })],
    ])("credits nothing for %s", async (_name, found) => {
        const t = tx();
        t.referralClick.findUnique.mockResolvedValue(found);
        expect(await bindTeamReferral(t, input, NOW)).toBe(false);
        expect(t.teamReferral.createMany).not.toHaveBeenCalled();
    });

    it("does nothing without a click id", async () => {
        const t = tx();
        expect(await bindTeamReferral(t, { ...input, clickId: null }, NOW)).toBe(false);
        expect(t.referralClick.findUnique).not.toHaveBeenCalled();
    });
});

describe("referralTokenFromCookies", () => {
    const from = (jar: Record<string, string>) => referralTokenFromCookies((name) => jar[name]);

    it("prefers the session link", () => {
        expect(from({ "cmf-ref": "session", "cmf-ref-kept": "kept", cmf_ref_consent: "granted" })).toBe("session");
    });

    it("uses the kept link only while the visitor's yes stands", () => {
        expect(from({ "cmf-ref-kept": "kept", cmf_ref_consent: "granted" })).toBe("kept");
        expect(from({ "cmf-ref-kept": "kept", cmf_ref_consent: "denied" })).toBeUndefined();
        expect(from({ "cmf-ref-kept": "kept" })).toBeUndefined();
    });
});

describe("sharedCookieDomain", () => {
    it.each([
        ["app.craftmyfunnel.live", "craftmyfunnel.live"],
        ["craftmyfunnel.live", "craftmyfunnel.live"],
        ["app.example.com:443", "example.com"],
        ["localhost:3000", undefined],
        ["127.0.0.1", undefined],
        [null, undefined],
    ])("%s -> %s", (host, domain) => {
        expect(sharedCookieDomain(host)).toBe(domain);
    });
});
