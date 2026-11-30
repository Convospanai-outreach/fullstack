import { beforeEach, describe, expect, it, vi } from "vitest";
import type { NextRequest } from "next/server";

const { mocks } = vi.hoisted(() => ({
    mocks: {
        getSuperAdminActor: vi.fn(),
        auditSuperAdmin: vi.fn(),
        prisma: {
            partner: { findMany: vi.fn(), create: vi.fn(), update: vi.fn() },
            partnerLink: { create: vi.fn(), updateMany: vi.fn() },
            featureFlag: { findUnique: vi.fn() },
        },
    },
}));
vi.mock("@/lib/superadmin/actor", () => ({ getSuperAdminActor: mocks.getSuperAdminActor, auditSuperAdmin: mocks.auditSuperAdmin }));
vi.mock("@/lib/db", () => ({ prisma: mocks.prisma }));

import { GET, POST } from "./route";

const post = (body: unknown) =>
    POST(new Request("https://app.example.com/api/superadmin/partners", { method: "POST", body: JSON.stringify(body) }) as unknown as NextRequest);
const listRequest = () => new Request("https://app.example.com/api/superadmin/partners") as unknown as NextRequest;

beforeEach(() => {
    vi.clearAllMocks();
    mocks.getSuperAdminActor.mockResolvedValue({ id: "admin-1", email: "admin@example.com" });
    mocks.auditSuperAdmin.mockResolvedValue(undefined);
});

describe("superadmin partners", () => {
    it("needs a superadmin", async () => {
        mocks.getSuperAdminActor.mockResolvedValue(null);
        expect((await GET(listRequest())).status).toBe(401);
        expect((await post({ action: "addPartner", name: "A", email: "a@b.co" })).status).toBe(401);
        expect(mocks.prisma.partner.create).not.toHaveBeenCalled();
    });

    it("lists partners with clicks and new workspaces per link", async () => {
        mocks.prisma.featureFlag.findUnique.mockResolvedValue({ isEnabled: true });
        mocks.prisma.partner.findMany.mockResolvedValue([
            { id: "p1", name: "A", email: "a@b.co", status: "approved", createdAt: "x", links: [{ id: "l1", code: "c", label: null, status: "active", createdAt: "x", _count: { clicks: 5, referrals: 2 } }] },
        ]);
        const body = await (await GET(listRequest())).json();
        expect(body.enabled).toBe(true);
        expect(body.partners[0].links[0]).toMatchObject({ clicks: 5, signups: 2 });
        expect(body.partners[0].links[0]._count).toBeUndefined();
    });

    it("adds a partner with a lower-case email and records who did it", async () => {
        const res = await post({ action: "addPartner", name: " Agency ", email: "Owner@Agency.com" });
        expect(res.status).toBe(200);
        expect(mocks.prisma.partner.create).toHaveBeenCalledWith({ data: { name: "Agency", email: "owner@agency.com", createdBy: "admin-1" } });
        expect(mocks.auditSuperAdmin).toHaveBeenCalledWith(expect.anything(), "PARTNER_ADDPARTNER", expect.anything(), expect.anything());
    });

    it("issues links with an unguessable code", async () => {
        await post({ action: "addLink", partnerId: "p1" });
        const code = mocks.prisma.partnerLink.create.mock.calls[0][0].data.code as string;
        expect(code).toMatch(/^[a-f0-9]{16}$/);
    });

    it("revokes only an active link", async () => {
        await post({ action: "revokeLink", linkId: "l1" });
        expect(mocks.prisma.partnerLink.updateMany).toHaveBeenCalledWith({
            where: { id: "l1", status: "active" },
            data: { status: "revoked", revokedAt: expect.any(Date) },
        });
    });

    it.each([
        [{ action: "addPartner", name: "A", email: "not-an-email" }],
        [{ action: "setPartnerStatus", partnerId: "p1", status: "deleted" }],
        [{ action: "dropTables" }],
    ])("rejects bad input %j", async (body) => {
        expect((await post(body)).status).toBe(400);
        expect(mocks.auditSuperAdmin).not.toHaveBeenCalled();
    });

    it("changes nothing when the audit record cannot be written", async () => {
        mocks.auditSuperAdmin.mockRejectedValue(new Error("db down"));
        expect((await post({ action: "addLink", partnerId: "p1" })).status).toBe(500);
        expect(mocks.prisma.partnerLink.create).not.toHaveBeenCalled();
    });

    it("answers 409 for a duplicate partner email", async () => {
        mocks.prisma.partner.create.mockRejectedValue(Object.assign(new Error("dup"), { code: "P2002" }));
        expect((await post({ action: "addPartner", name: "A", email: "a@b.co" })).status).toBe(409);
    });
});
