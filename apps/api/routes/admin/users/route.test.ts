import { beforeEach, describe, expect, it, vi } from "vitest";
import { UserRole } from "@prisma/client";

const { mockGetAdminUser, mockPrisma, mockWriteAuditLog, mockDispatchAuditWebhook } = vi.hoisted(() => {
    const user = { findMany: vi.fn(), findUnique: vi.fn(), create: vi.fn(), update: vi.fn() };
    const tx = { user };
    return {
        mockGetAdminUser: vi.fn(),
        mockPrisma: {
            user,
            teamMember: { findFirst: vi.fn() },
            $transaction: vi.fn(async (fn: (client: unknown) => unknown) => fn(tx)),
            tx,
        },
        mockWriteAuditLog: vi.fn(),
        mockDispatchAuditWebhook: vi.fn(),
    };
});

vi.mock("@/lib/admin", () => ({ getAdminUser: mockGetAdminUser }));
vi.mock("@/lib/db", () => ({ prisma: mockPrisma }));
vi.mock("@/lib/governance/audit", () => ({ writeAuditLog: mockWriteAuditLog, dispatchAuditWebhook: mockDispatchAuditWebhook }));

import { GET, POST, PATCH } from "./route";

function jsonRequest(body: any) {
    return new Request("http://localhost", { method: "POST", body: JSON.stringify(body) });
}

describe("admin/users route - platform-admin scoping", () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mockWriteAuditLog.mockResolvedValue({ id: "log-1", createdAt: new Date() });
        mockDispatchAuditWebhook.mockResolvedValue(undefined);
        mockPrisma.$transaction.mockImplementation(async (fn: (client: unknown) => unknown) => fn(mockPrisma.tx));
    });

    describe("GET", () => {
        it("403s an ORG_ADMIN and never lists users", async () => {
            mockGetAdminUser.mockResolvedValue(null);

            const res = await GET();

            expect(res.status).toBe(403);
            expect(mockGetAdminUser).toHaveBeenCalledWith(UserRole.SYSTEM_ADMIN);
            expect(mockPrisma.user.findMany).not.toHaveBeenCalled();
        });

        it("allows a SYSTEM_ADMIN to list all users", async () => {
            mockGetAdminUser.mockResolvedValue({ id: "admin-1", enterpriseRole: "SYSTEM_ADMIN" });
            mockPrisma.user.findMany.mockResolvedValue([{ id: "u1" }]);

            const res = await GET();

            expect(res.status).toBe(200);
            expect(mockPrisma.user.findMany).toHaveBeenCalled();
        });
    });

    describe("POST", () => {
        it("403s an ORG_ADMIN and never creates a user", async () => {
            mockGetAdminUser.mockResolvedValue(null);

            const res = await POST(jsonRequest({ email: "a@b.com" }) as any);

            expect(res.status).toBe(403);
            expect(mockPrisma.user.create).not.toHaveBeenCalled();
        });

        it("allows a SYSTEM_ADMIN to create a user", async () => {
            mockGetAdminUser.mockResolvedValue({ id: "admin-1", enterpriseRole: "SYSTEM_ADMIN" });
            mockPrisma.user.findUnique.mockResolvedValue(null);
            mockPrisma.user.create.mockResolvedValue({ id: "u2", email: "a@b.com" });
            mockPrisma.teamMember.findFirst.mockResolvedValue(null);

            const res = await POST(jsonRequest({ email: "a@b.com" }) as any);

            expect(res.status).toBe(200);
            expect(mockPrisma.user.create).toHaveBeenCalled();
        });
    });

    describe("PATCH", () => {
        it("403s an ORG_ADMIN and never updates a user's role", async () => {
            mockGetAdminUser.mockResolvedValue(null);

            const res = await PATCH(jsonRequest({ id: "u1", enterpriseRole: "ORG_ADMIN" }) as any);

            expect(res.status).toBe(403);
            expect(mockPrisma.user.update).not.toHaveBeenCalled();
        });

        it("allows a SYSTEM_ADMIN to update a user's role", async () => {
            mockGetAdminUser.mockResolvedValue({ id: "admin-1", enterpriseRole: "SYSTEM_ADMIN" });
            mockPrisma.user.update.mockResolvedValue({ id: "u1", enterpriseRole: "ORG_ADMIN" });
            mockPrisma.teamMember.findFirst.mockResolvedValue(null);

            const res = await PATCH(jsonRequest({ id: "u1", enterpriseRole: "ORG_ADMIN" }) as any);

            expect(res.status).toBe(200);
            expect(mockPrisma.user.update).toHaveBeenCalledWith({
                where: { id: "u1" },
                data: { enterpriseRole: "ORG_ADMIN" },
                omit: { password: true },
            });
        });
    });

    describe("audit trail", () => {
        beforeEach(() => {
            mockGetAdminUser.mockResolvedValue({ id: "admin-1", enterpriseRole: "SYSTEM_ADMIN" });
            mockPrisma.teamMember.findFirst.mockResolvedValue({ teamId: "team-1" });
        });

        it("writes a role change's audit row on the same transaction client as the update", async () => {
            mockPrisma.user.update.mockResolvedValue({ id: "u1", enterpriseRole: "ORG_ADMIN" });

            const res = await PATCH(jsonRequest({ id: "u1", enterpriseRole: "ORG_ADMIN" }) as any);

            expect(res.status).toBe(200);
            expect(mockWriteAuditLog).toHaveBeenCalledWith(
                mockPrisma.tx,
                expect.objectContaining({ orgId: "team-1", action: "ADMIN_USER_ROLE_UPDATED", entityId: "u1" })
            );
            expect(mockDispatchAuditWebhook).toHaveBeenCalledTimes(1);
        });

        it("fails the role change, and announces nothing, when the audit row cannot be written", async () => {
            mockPrisma.user.update.mockResolvedValue({ id: "u1", enterpriseRole: "ORG_ADMIN" });
            mockWriteAuditLog.mockRejectedValue(new Error("audit table unavailable"));

            const res = await PATCH(jsonRequest({ id: "u1", enterpriseRole: "ORG_ADMIN" }) as any);

            expect(res.status).toBeGreaterThanOrEqual(500);
            expect(mockDispatchAuditWebhook).not.toHaveBeenCalled();
        });

        it("fails the user creation, and announces nothing, when the audit row cannot be written", async () => {
            mockPrisma.user.findUnique.mockResolvedValue(null);
            mockPrisma.user.create.mockResolvedValue({ id: "u2", email: "a@b.com", role: "user", enterpriseRole: "SALES_USER" });
            mockWriteAuditLog.mockRejectedValue(new Error("audit table unavailable"));

            const res = await POST(jsonRequest({ email: "a@b.com" }) as any);

            expect(res.status).toBeGreaterThanOrEqual(500);
            expect(mockDispatchAuditWebhook).not.toHaveBeenCalled();
        });

        it("still changes the role when the admin has no team to record it under", async () => {
            mockPrisma.teamMember.findFirst.mockResolvedValue(null);
            mockPrisma.user.update.mockResolvedValue({ id: "u1", enterpriseRole: "ORG_ADMIN" });

            const res = await PATCH(jsonRequest({ id: "u1", enterpriseRole: "ORG_ADMIN" }) as any);

            expect(res.status).toBe(200);
            expect(mockWriteAuditLog).not.toHaveBeenCalled();
        });
    });
});

describe("admin/users responses", () => {
    const row = { id: "u1", email: "a@example.test", password: "stored-hash" };
    // Applies the query's `omit` to a full row, as Prisma would.
    const query = async (args: { omit?: Record<string, boolean> } = {}) =>
        Object.fromEntries(Object.entries(row).filter(([key]) => !args.omit?.[key]));

    beforeEach(() => {
        vi.clearAllMocks();
        mockGetAdminUser.mockResolvedValue({ id: "admin-1", enterpriseRole: "SYSTEM_ADMIN" });
        mockPrisma.teamMember.findFirst.mockResolvedValue(null);
        mockPrisma.user.findUnique.mockResolvedValue(null);
        mockPrisma.user.findMany.mockImplementation(async (args) => [await query(args)]);
        mockPrisma.user.create.mockImplementation(query);
        mockPrisma.user.update.mockImplementation(query);
    });

    it.each([
        ["GET", () => GET()],
        ["POST", () => POST(jsonRequest({ email: row.email }) as any)],
        ["PATCH", () => PATCH(jsonRequest({ id: "u1", enterpriseRole: "ORG_ADMIN" }) as any)],
    ])("%s returns user rows without the password column", async (_method, call) => {
        const text = await (await call()).text();

        expect(text).toContain(row.email);
        expect(text).not.toContain("password");
    });

    it("GET asks for only the id and name of each user's teams", async () => {
        await GET();

        expect(mockPrisma.user.findMany).toHaveBeenCalledWith(expect.objectContaining({
            include: { memberships: { include: { team: { select: { id: true, name: true } } } } },
        }));
    });
});
