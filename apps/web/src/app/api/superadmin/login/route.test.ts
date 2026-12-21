import { describe, it, expect, vi, beforeEach } from "vitest";
import type { NextRequest } from "next/server";

const { findUnique, verify } = vi.hoisted(() => ({ findUnique: vi.fn(), verify: vi.fn(async () => false) }));
vi.mock("@/lib/db", () => ({ prisma: { user: { findUnique } } }));
vi.mock("@/lib/superadmin/crypto", () => ({ verifySuperAdminPassword: verify }));
vi.mock("@/lib/rateLimit", () => ({
    checkRateLimit: vi.fn(async () => ({ allowed: true, remaining: 4, resetTime: Date.now() + 1000 })),
    RATE_LIMITS: { AUTH: {} },
}));

import { POST } from "./route";

const req = (url: string, body: unknown) => new Request(url, { method: "POST", body: JSON.stringify(body) }) as unknown as NextRequest;


const login = () => POST(req("http://x.test/api/superadmin/login", { email: "a@b.test", password: "pw" }));

describe("superadmin login timing", () => {
    beforeEach(() => vi.clearAllMocks());

    it("still runs a password hash check when the account has no superadmin credential", async () => {
        findUnique.mockResolvedValue(null);
        expect((await login()).status).toBe(401);
        expect(verify).toHaveBeenCalledTimes(1);
    });

    it("still runs a password hash check when the account is locked", async () => {
        findUnique.mockResolvedValue({ id: "u1", email: "a@b.test", enterpriseRole: "SUPER_ADMIN", superAdminCredential: { lockedUntil: new Date(Date.now() + 60_000), failedAttempts: 5, passwordHash: "x" } });
        expect((await login()).status).toBe(401);
        expect(verify).toHaveBeenCalledTimes(1);
    });
});
