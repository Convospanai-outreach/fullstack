import { beforeEach, describe, expect, it, vi } from "vitest";

const { mockPrisma, mockInfo } = vi.hoisted(() => ({
    mockPrisma: { user: { findUnique: vi.fn(), create: vi.fn() } },
    mockInfo: vi.fn(),
}));

vi.mock("@/lib/db", () => ({ prisma: mockPrisma }));
vi.mock("@/lib/logger", () => ({ logger: { info: mockInfo, warn: vi.fn(), error: vi.fn() } }));
vi.mock("@/lib/emailService", () => ({
    EmailService: { createVerificationToken: vi.fn().mockResolvedValue("tok"), sendVerificationEmail: vi.fn().mockResolvedValue(undefined) },
}));
vi.mock("@/lib/rateLimit", () => ({ applyRateLimit: vi.fn().mockResolvedValue(null), RATE_LIMITS: { REGISTRATION: {} } }));
vi.mock("@/lib/sso/oidc", () => ({ isSsoEnforcedForEmail: vi.fn().mockResolvedValue(false) }));
vi.mock("@/lib/passwordAuth", async (importOriginal) => ({
    ...(await importOriginal<typeof import("@/lib/passwordAuth")>()),
    hashPassword: vi.fn().mockResolvedValue("hashed"),
}));
vi.mock("@/lib/botCheck", () => ({
    allowForEmail: vi.fn().mockResolvedValue(true),
    clientIpFromRequest: () => "203.0.113.20",
    isBreachedPassword: vi.fn().mockResolvedValue(false),
    looksLikeBot: () => false,
    verifyTurnstile: vi.fn().mockResolvedValue(true),
}));
vi.mock("@/lib/referrals", () => ({
    referralTokenFromCookies: (get: (name: string) => string | undefined) => get("cmf-ref"),
    usableReferralClickId: vi.fn(async () => null),
}));

import { POST } from "./route";
import { usableReferralClickId } from "@/lib/referrals";
import { TERMS_VERSION } from "@/lib/passwordAuth";

const signup = {
    email: "new.user@example.com",
    password: "a-long-enough-passphrase-1!",
    firstName: "New",
    lastName: "User",
    phone: "+14155550123",
    company: "Acme",
    consent: true,
};

function register(body: unknown = signup, referralCookie?: string) {
    const req = Object.assign(new Request("http://localhost/api/register", { method: "POST", body: JSON.stringify(body) }), {
        cookies: { get: (name: string) => (name === "cmf-ref" && referralCookie ? { name, value: referralCookie } : undefined) },
    });
    return POST(req as any);
}

describe("POST /api/register - record of the new account", () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mockPrisma.user.findUnique.mockResolvedValue(null);
        mockPrisma.user.create.mockResolvedValue({ id: "user-new" });
    });

    it("logs that the account was created, from where, without the email or password", async () => {
        const res = await register();

        expect(res.status).toBe(201);
        expect(mockInfo).toHaveBeenCalledWith("auth.registered", { userId: "user-new", ip: "203.0.113.20" });
        const logged = JSON.stringify(mockInfo.mock.calls);
        expect(logged).not.toContain("new.user@example.com");
        expect(logged).not.toContain("a-long-enough-passphrase-1!");
    });

    it("logs nothing when the email is already registered", async () => {
        mockPrisma.user.findUnique.mockResolvedValue({ id: "existing" });

        const res = await register();

        expect(res.status).toBe(409);
        expect(mockInfo).not.toHaveBeenCalled();
    });
});

describe("POST /api/register - signup consent", () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mockPrisma.user.findUnique.mockResolvedValue(null);
        mockPrisma.user.create.mockResolvedValue({ id: "user-new" });
    });

    it.each([
        ["missing", (({ consent: _c, ...rest }) => rest)(signup)],
        ["false", { ...signup, consent: false }],
        ["a string", { ...signup, consent: "true" }],
    ])("rejects the signup when consent is %s, and creates nothing", async (_label, body) => {
        const res = await register(body);

        expect(res.status).toBe(400);
        expect((await res.json()).error).toMatch(/18 or older/);
        expect(mockPrisma.user.create).not.toHaveBeenCalled();
    });

    it("stores when and to which version the user consented", async () => {
        const res = await register();

        expect(res.status).toBe(201);
        const data = mockPrisma.user.create.mock.calls[0]![0].data;
        expect(data.acceptedTermsAt).toBeInstanceOf(Date);
        expect(data.termsVersion).toBe(TERMS_VERSION);
        expect(data).not.toHaveProperty("consent");
    });
});

describe("POST /api/register - partner referral", () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mockPrisma.user.findUnique.mockResolvedValue(null);
        mockPrisma.user.create.mockResolvedValue({ id: "user-new" });
    });

    it("keeps a usable partner click on the new account until its team is created", async () => {
        vi.mocked(usableReferralClickId).mockResolvedValue("click-1");
        const res = await register(signup, "token-1");
        expect(res.status).toBe(201);
        expect(usableReferralClickId).toHaveBeenCalledWith("token-1", signup.email);
        expect(mockPrisma.user.create.mock.calls[0]![0].data.pendingReferralClickId).toBe("click-1");
    });

    it("stores nothing without a usable click", async () => {
        vi.mocked(usableReferralClickId).mockResolvedValue(null);
        await register();
        expect(mockPrisma.user.create.mock.calls[0]![0].data.pendingReferralClickId).toBeNull();
    });
});
