import { beforeEach, describe, expect, it, vi } from "vitest";
import { createHash } from "crypto";

const m = vi.hoisted(() => {
    const tx = {
        verificationToken: { deleteMany: vi.fn() },
        user: { updateMany: vi.fn() },
        session: { deleteMany: vi.fn() },
    };
    const prisma = {
        user: { findUnique: vi.fn() },
        verificationToken: { findUnique: vi.fn(), create: vi.fn(), deleteMany: vi.fn() },
        $transaction: vi.fn(),
    };
    return { tx, prisma, send: vi.fn(), sso: vi.fn(), breached: vi.fn(), after: [] as Array<() => Promise<void>> };
});

vi.mock("@/lib/db", () => ({ prisma: m.prisma }));
vi.mock("@/lib/email/smtpClient", () => ({ sendViaSMTP: m.send }));
vi.mock("@/lib/sso/oidc", () => ({ isSsoEnforcedForEmail: m.sso }));
vi.mock("@/lib/passwordOnboarding", () => ({ provisionUserTeam: vi.fn() }));
vi.mock("@/lib/botCheck", () => ({ allowForEmail: vi.fn(async () => true), isBreachedPassword: m.breached }));
vi.mock("@/lib/rateLimit", () => ({ applyRateLimit: vi.fn(async () => null), RATE_LIMITS: { REGISTRATION: {} } }));
vi.mock("next/server", async (importOriginal) => ({
    ...(await importOriginal<typeof import("next/server")>()),
    after: (task: () => Promise<void>) => m.after.push(task),
}));

import { POST as requestReset } from "@/app/api/auth/password-reset/request/route";
import { POST as confirmReset } from "@/app/api/auth/password-reset/confirm/route";

const post = (body: unknown) => new Request("http://localhost/x", { method: "POST", body: JSON.stringify(body) }) as any;
const sha = (value: string) => createHash("sha256").update(value).digest("hex");
const account = { id: "u1", email: "ada@example.com", firstName: "Ada", name: null, password: "hash", suspendedAt: null, emailVerified: null };

beforeEach(() => {
    vi.clearAllMocks();
    m.after.length = 0;
    m.prisma.user.findUnique.mockResolvedValue(account);
    m.prisma.$transaction.mockImplementation((run: any) => run(m.tx));
    m.tx.verificationToken.deleteMany.mockResolvedValue({ count: 1 });
    m.tx.user.updateMany.mockResolvedValue({ count: 1 });
    m.send.mockResolvedValue({ success: true });
    m.sso.mockResolvedValue(false);
    m.breached.mockResolvedValue(false);
});

describe("asking for a reset link", () => {
    const ask = async () => {
        const response = await requestReset(post({ email: " Ada@Example.com " }));
        const answer = { status: response.status, body: await response.json() };
        // Nothing about the account is looked up before the answer is ready.
        expect(m.prisma.user.findUnique).not.toHaveBeenCalled();
        for (const task of m.after) await task();
        return answer;
    };
    const SAME = { status: 200, body: { success: true } };

    it("emails a password account a link, storing only the token's hash", async () => {
        expect(await ask()).toEqual(SAME);

        const sent = m.send.mock.calls[0]![1];
        const token = /forgot-password\/reset#token=([\w-]+)/.exec(sent.text)![1]!;
        expect(sent.to).toBe("ada@example.com");
        expect(m.prisma.verificationToken.create.mock.calls[0]![0].data).toMatchObject({ identifier: "password-reset:u1", token: sha(token) });
    });

    it("keeps the earlier link when the new email cannot be sent", async () => {
        m.send.mockResolvedValue({ success: false, error: "refused" });
        vi.spyOn(console, "error").mockImplementation(() => {});

        expect(await ask()).toEqual(SAME);

        const created = m.prisma.verificationToken.create.mock.calls[0]![0].data.token;
        expect(m.prisma.verificationToken.deleteMany.mock.calls).toEqual([[{ where: { token: created } }]]);
    });

    it.each([
        ["an unknown address", () => m.prisma.user.findUnique.mockResolvedValue(null)],
        ["a Google-only account", () => m.prisma.user.findUnique.mockResolvedValue({ ...account, password: null })],
        ["a suspended account", () => m.prisma.user.findUnique.mockResolvedValue({ ...account, suspendedAt: new Date() })],
        ["an SSO-only domain", () => m.sso.mockResolvedValue(true)],
    ])("answers the same and sends nothing for %s", async (_name, arrange) => {
        arrange();

        expect(await ask()).toEqual(SAME);
        expect(m.send).not.toHaveBeenCalled();
        expect(m.prisma.verificationToken.create).not.toHaveBeenCalled();
    });
});

describe("using a reset link", () => {
    const later = () => new Date(Date.now() + 60_000);
    const password = "correct horse battery";
    const use = (body: object = {}) => confirmReset(post({ token: "tok", password, ...body }));

    beforeEach(() => {
        m.prisma.verificationToken.findUnique.mockResolvedValue({ identifier: "password-reset:u1", expires: later() });
    });

    it("sets the password, verifies the address and ends every session", async () => {
        expect((await use()).status).toBe(200);

        expect(m.prisma.verificationToken.findUnique).toHaveBeenCalledWith({ where: { token: sha("tok") } });
        const { data } = m.tx.user.updateMany.mock.calls[0]![0];
        expect(data.sessionVersion).toEqual({ increment: 1 });
        expect(data.emailVerified).toBeInstanceOf(Date);
        expect(data.password).not.toContain(password);
        expect(m.tx.session.deleteMany).toHaveBeenCalledWith({ where: { userId: "u1" } });
    });

    it.each([
        ["an unknown link", null],
        ["an expired link", { identifier: "password-reset:u1", expires: new Date(0) }],
        ["a partner sign-in token", { identifier: "partner-login:u1", expires: later() }],
    ])("refuses %s", async (_name, row) => {
        m.prisma.verificationToken.findUnique.mockResolvedValue(row);

        expect((await use()).status).toBe(400);
        expect(m.tx.user.updateMany).not.toHaveBeenCalled();
    });

    it("changes nothing more if the account was suspended meanwhile", async () => {
        m.tx.user.updateMany.mockResolvedValue({ count: 0 });

        expect((await use()).status).toBe(400);
        expect(m.tx.session.deleteMany).not.toHaveBeenCalled();
    });

    it("refuses a link that was used a moment ago", async () => {
        m.tx.verificationToken.deleteMany.mockResolvedValue({ count: 0 });

        expect((await use()).status).toBe(400);
        expect(m.tx.user.updateMany).not.toHaveBeenCalled();
    });

    it.each([
        ["too short", "short", false],
        ["containing the email name", "ada.password.1234567", false],
        ["breached", password, true],
    ])("refuses a password that is %s", async (_name, chosen, breached) => {
        m.breached.mockResolvedValue(breached);
        m.prisma.user.findUnique.mockResolvedValue({ ...account, email: "ada.password@example.com" });

        expect((await use({ password: chosen })).status).toBe(400);
        expect(m.tx.user.updateMany).not.toHaveBeenCalled();
    });
});
