import { beforeEach, describe, expect, it, vi } from "vitest";

const { mockGetServerSession, mockPrisma, mockAudit } = vi.hoisted(() => {
    const user = { findMany: vi.fn(), findUnique: vi.fn(), update: vi.fn() };
    const teamMember = { updateMany: vi.fn() };
    // What the route sees inside prisma.$transaction: audited changes go through this client.
    const tx = { user, teamMember };
    return {
        mockGetServerSession: vi.fn(),
        mockAudit: vi.fn(),
        mockPrisma: {
            user,
            teamMember,
            tx,
            $transaction: vi.fn(async (fn: (client: unknown) => unknown) => fn(tx)),
        },
    };
});

vi.mock("next-auth", () => ({ getServerSession: mockGetServerSession }));
vi.mock("@/lib/auth", () => ({
    authOptions: {},
    canManageUsers: (role: string) => role === "SUPER_ADMIN" || role === "SYSTEM_ADMIN" || role === "ORG_ADMIN",
    isSuperAdminRole: (role: string) => role === "SUPER_ADMIN" || role === "SYSTEM_ADMIN",
}));
vi.mock("@/lib/db", () => ({ prisma: mockPrisma }));
vi.mock("@/modules/audit/auditService", () => ({ AuditService: { log: mockAudit } }));

import { GET, PATCH } from "./route";

function patchRequest(body: unknown) {
    return new Request("http://localhost/api/admin/users", {
        method: "PATCH",
        body: JSON.stringify(body),
    }) as any;
}

function actAs(enterpriseRole: string, targetRole = "user", target: object = {}) {
    mockGetServerSession.mockResolvedValue({ user: { id: "actor" } });
    mockPrisma.user.findUnique.mockImplementation(async ({ where }: { where: { id: string } }) => {
        if (where.id === "actor") {
            return { id: "actor", enterpriseRole, memberships: [{ teamId: "t1", status: "active" }] };
        }
        return { id: "target", email: "t@example.com", role: targetRole, enterpriseRole: "SALES_USER", memberships: [{ teamId: "t1", status: "active" }], ...target };
    });
    mockPrisma.user.update.mockImplementation(async ({ data }: { data: object }) => ({ id: "target", ...data }));
}

describe("PATCH /api/admin/users - legacy role", () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mockPrisma.$transaction.mockImplementation(async (fn: (client: unknown) => unknown) => fn(mockPrisma.tx));
    });

    it.each(["admin", "superadmin"])("rejects an ORG_ADMIN granting legacy role %s", async (role) => {
        actAs("ORG_ADMIN");
        const res = await PATCH(patchRequest({ id: "target", role }));
        expect(res.status).toBe(403);
        expect(mockPrisma.user.update).not.toHaveBeenCalled();
    });

    it("rejects an ORG_ADMIN granting themselves legacy admin", async () => {
        actAs("ORG_ADMIN");
        const res = await PATCH(patchRequest({ id: "actor", role: "admin" }));
        expect(res.status).toBe(403);
        expect(mockPrisma.user.update).not.toHaveBeenCalled();
    });

    it("still lets an ORG_ADMIN set legacy role user", async () => {
        actAs("ORG_ADMIN");
        const res = await PATCH(patchRequest({ id: "target", role: "user" }));
        expect(res.status).toBe(200);
        expect(mockPrisma.user.update).toHaveBeenCalledWith(expect.objectContaining({ data: { role: "user" } }));
    });

    it("lets an ORG_ADMIN resave a user whose legacy role is already admin", async () => {
        actAs("ORG_ADMIN", "admin");
        const res = await PATCH(patchRequest({ id: "target", role: "admin", enterpriseRole: "SALES_USER" }));
        expect(res.status).toBe(200);
    });

    it("lets a SUPER_ADMIN grant legacy role admin", async () => {
        actAs("SUPER_ADMIN");
        const res = await PATCH(patchRequest({ id: "target", role: "admin" }));
        expect(res.status).toBe(200);
        expect(mockPrisma.user.update).toHaveBeenCalledWith(expect.objectContaining({ data: { role: "admin" } }));
    });
});

describe("PATCH /api/admin/users - audit trail", () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mockPrisma.$transaction.mockImplementation(async (fn: (client: unknown) => unknown) => fn(mockPrisma.tx));
        mockAudit.mockResolvedValue(undefined);
    });

    it("writes a role change's audit row, strictly, on the transaction client of the update", async () => {
        actAs("SUPER_ADMIN");

        const res = await PATCH(patchRequest({ id: "target", enterpriseRole: "ORG_ADMIN" }));

        expect(res.status).toBe(200);
        expect(mockAudit).toHaveBeenCalledWith(
            "t1", "actor", "role_changed", "User", "target",
            { role: undefined, enterpriseRole: "ORG_ADMIN" },
            null, null, true, mockPrisma.tx
        );
    });

    it("fails the role change when its audit row cannot be written", async () => {
        actAs("SUPER_ADMIN");
        mockAudit.mockRejectedValue(new Error("audit table unavailable"));

        await expect(PATCH(patchRequest({ id: "target", enterpriseRole: "ORG_ADMIN" }))).rejects.toThrow("audit table unavailable");
    });

    it("deactivates a user and writes the audit row on one transaction client", async () => {
        actAs("SUPER_ADMIN");

        const res = await PATCH(patchRequest({ id: "target", status: "inactive" }));

        expect(res.status).toBe(200);
        expect(mockPrisma.tx.teamMember.updateMany).toHaveBeenCalled();
        expect(mockAudit).toHaveBeenCalledWith(
            "t1", "actor", "user_deactivated", "User", "target",
            { email: "t@example.com" },
            null, null, true, mockPrisma.tx
        );
    });
});


describe("PATCH /api/admin/users - accounts beyond the admin's own teams", () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mockPrisma.$transaction.mockImplementation(async (fn: (client: unknown) => unknown) => fn(mockPrisma.tx));
    });

    const member = (...teamIds: string[]) => teamIds.map((teamId) => ({ teamId, status: "active" }));

    it.each([
        ["a super admin's role", { enterpriseRole: "SUPER_ADMIN" }, { enterpriseRole: "VIEWER" }],
        ["a legacy admin's legacy role", { role: "admin" }, { role: "user" }],
        ["a legacy admin's role", { role: "admin" }, { enterpriseRole: "VIEWER" }],
        ["the role of someone who is also in another team", { memberships: member("t1", "t2") }, { enterpriseRole: "VIEWER" }],
    ])("rejects an ORG_ADMIN changing %s", async (_name, target, change) => {
        actAs("ORG_ADMIN", "user", target);
        const res = await PATCH(patchRequest({ id: "target", ...change }));
        expect(res.status).toBe(403);
        expect(mockPrisma.user.update).not.toHaveBeenCalled();
    });

    it("lets an ORG_ADMIN change the role of someone only in their team", async () => {
        actAs("ORG_ADMIN");
        const res = await PATCH(patchRequest({ id: "target", enterpriseRole: "VIEWER" }));
        expect(res.status).toBe(200);
    });

    it("lets an ORG_ADMIN resave unchanged roles of someone also in another team", async () => {
        actAs("ORG_ADMIN", "user", { memberships: member("t1", "t2") });
        const res = await PATCH(patchRequest({ id: "target", role: "user", enterpriseRole: "SALES_USER" }));
        expect(res.status).toBe(200);
    });

    it("lets a SUPER_ADMIN change the role of someone in several teams", async () => {
        actAs("SUPER_ADMIN", "admin", { memberships: member("t1", "t2") });
        const res = await PATCH(patchRequest({ id: "target", enterpriseRole: "VIEWER" }));
        expect(res.status).toBe(200);
    });
});

describe("/api/admin/users responses", () => {
    const row = { id: "target", email: "t@example.com", password: "stored-hash", role: "user", memberships: [{ teamId: "t1", status: "active" }] };
    // Applies the query's `omit` to a full row, as Prisma would.
    const query = async (args: { omit?: Record<string, boolean> } = {}) =>
        Object.fromEntries(Object.entries(row).filter(([key]) => !args.omit?.[key]));

    beforeEach(() => {
        vi.clearAllMocks();
        mockPrisma.$transaction.mockImplementation(async (fn: (client: unknown) => unknown) => fn(mockPrisma.tx));
        mockGetServerSession.mockResolvedValue({ user: { id: "actor" } });
        mockPrisma.user.findUnique.mockImplementation(async (args) =>
            args.where.id === "actor" ? { id: "actor", enterpriseRole: "SUPER_ADMIN", memberships: [] } : query(args));
        mockPrisma.user.findMany.mockImplementation(async (args) => [await query(args)]);
        mockPrisma.user.update.mockImplementation(query);
    });

    it.each([
        ["GET", () => GET()],
        ["PATCH with a change", () => PATCH(patchRequest({ id: "target", role: "admin" }))],
        ["PATCH without a change", () => PATCH(patchRequest({ id: "target" }))],
    ])("%s returns user rows without the password column", async (_name, call) => {
        const text = await (await call()).text();

        expect(text).toContain(row.email);
        expect(text).not.toContain("password");
    });
});
