import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { mockGetServerSession, mockPrisma, mockAudit, mockIsSuperAdminRole, mockSendInviteEmail, mockCookieGet, mockCheckSeats } = vi.hoisted(() => ({
    mockCheckSeats: vi.fn().mockResolvedValue({ enforced: false, fits: true, paidSeats: 0, used: 0, needed: 1 }),
    mockCookieGet: vi.fn(),
    mockGetServerSession: vi.fn(),
    mockSendInviteEmail: vi.fn().mockResolvedValue(false),
    mockAudit: vi.fn(),
    mockIsSuperAdminRole: vi.fn().mockReturnValue(true),
    mockPrisma: {
        user: { findUnique: vi.fn() },
        inviteRequest: { findUnique: vi.fn(), update: vi.fn(), findMany: vi.fn() },
        team: { create: vi.fn() },
        userInvitation: { create: vi.fn(), findMany: vi.fn().mockResolvedValue([]), findUnique: vi.fn(), update: vi.fn(), updateMany: vi.fn(), count: vi.fn().mockResolvedValue(0) },
        teamMember: { create: vi.fn(), findFirst: vi.fn(), update: vi.fn(), findMany: vi.fn().mockResolvedValue([]) },
        $transaction: vi.fn(),
    },
}));

// The bulk path writes each invitation in a transaction.
mockPrisma.$transaction.mockImplementation(async (run: any) => run(mockPrisma));

vi.mock("next-auth", () => ({ getServerSession: mockGetServerSession }));
vi.mock("next/headers", () => ({ cookies: async () => ({ get: mockCookieGet }) }));
vi.mock("@/lib/auth", () => ({
    authOptions: {},
    canInviteUsers: () => true,
    isSuperAdminRole: mockIsSuperAdminRole,
}));
vi.mock("@/lib/db", () => ({ prisma: mockPrisma }));
vi.mock("@/modules/audit/auditService", () => ({ AuditService: { log: mockAudit } }));
vi.mock("@/lib/teamSeats", () => ({ checkSeatsAvailable: mockCheckSeats, SEATS_FULL_MESSAGE: "All paid seats are in use." }));
vi.mock("@/lib/invitations", () => ({
    createInviteToken: () => "raw-token",
    getInviteLink: (token: string) => `https://app.example.com/signup?token=${token}`,
    hashInviteToken: (token: string) => `hashed-${token}`,
    INVITE_TTL_MS: 7 * 24 * 60 * 60 * 1000,
    isAssignableInviteRole: () => true,
    maybeSendInviteEmail: mockSendInviteEmail,
}));

function patchRequest(body: unknown) {
    return new Request("http://localhost/api/admin/invites", {
        method: "PATCH",
        body: JSON.stringify(body),
    }) as any;
}

function postRequest(body: unknown) {
    return new Request("http://localhost/api/admin/invites", {
        method: "POST",
        body: JSON.stringify(body),
    }) as any;
}

describe("PATCH /api/admin/invites - approve-request", () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mockIsSuperAdminRole.mockReturnValue(true);
        mockGetServerSession.mockResolvedValue({ user: { id: "admin-1" } });
        mockPrisma.user.findUnique.mockResolvedValue({
            id: "admin-1",
            enterpriseRole: "SUPER_ADMIN",
            memberships: [{ teamId: "admins-existing-team", status: "active" }],
        });
        mockPrisma.inviteRequest.findUnique.mockResolvedValue({
            id: "req-1",
            email: "founder@example.com",
            company: "Acme",
            status: "WAITLISTED",
        });
        mockPrisma.$transaction.mockImplementation((cb: any) => cb(mockPrisma));
        mockPrisma.team.create.mockResolvedValue({ id: "new-team-1", name: "Acme Workspace" });
        mockPrisma.userInvitation.create.mockResolvedValue({
            id: "invite-1",
            team: { id: "new-team-1", name: "Acme Workspace" },
        });
        mockPrisma.inviteRequest.update.mockResolvedValue({});
        mockPrisma.teamMember.create.mockResolvedValue({});
        mockAudit.mockResolvedValue(undefined);
    });

    it("creates a brand-new team for the approved requester instead of reusing the admin's team", async () => {
        const { PATCH } = await import("./route");

        const response = await PATCH(patchRequest({ action: "approve-request", id: "req-1" }));

        expect(response.status).toBe(200);
        expect(mockPrisma.team.create).toHaveBeenCalledWith({ data: { name: "Acme Workspace" } });
        expect(mockPrisma.userInvitation.create).toHaveBeenCalledWith(
            expect.objectContaining({ data: expect.objectContaining({ teamId: "new-team-1" }) })
        );
        // Must NOT use the approving admin's own existing team.
        expect(mockPrisma.userInvitation.create).not.toHaveBeenCalledWith(
            expect.objectContaining({ data: expect.objectContaining({ teamId: "admins-existing-team" }) })
        );
    });

    it("reserves the founder's placeholder membership as \"owner\", not \"member\"", async () => {
        const { PATCH } = await import("./route");

        await PATCH(patchRequest({ action: "approve-request", id: "req-1" }));

        expect(mockPrisma.teamMember.create).toHaveBeenCalledWith({
            data: { teamId: "new-team-1", email: "founder@example.com", role: "owner", status: "invited" },
        });
    });
});

describe("/api/admin/invites - InviteRequest actions are platform-admin-only", () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mockGetServerSession.mockResolvedValue({ user: { id: "org-admin-1" } });
        mockPrisma.user.findUnique.mockResolvedValue({
            id: "org-admin-1",
            enterpriseRole: "ORG_ADMIN",
            memberships: [{ teamId: "org-admins-team", status: "active" }],
        });
        mockPrisma.userInvitation.findMany.mockResolvedValue([]);
    });

    it("does not let a workspace-level ORG_ADMIN see the platform-wide invite-request waitlist", async () => {
        mockIsSuperAdminRole.mockReturnValue(false);
        const { GET } = await import("./route");

        const response = await GET();
        const body = await response.json();

        expect(body.inviteRequests).toEqual([]);
        expect(mockPrisma.inviteRequest.findMany).not.toHaveBeenCalled();
    });

    it("lets a genuine platform admin see the invite-request waitlist", async () => {
        mockIsSuperAdminRole.mockReturnValue(true);
        mockPrisma.inviteRequest.findMany.mockResolvedValue([{ id: "req-1" }]);
        const { GET } = await import("./route");

        const response = await GET();
        const body = await response.json();

        expect(body.inviteRequests).toEqual([{ id: "req-1" }]);
    });

    it.each(["reject-request", "mark-used-request", "approve-request"])(
        "refuses a workspace-level ORG_ADMIN's %s on another company's invite request",
        async (action) => {
            mockIsSuperAdminRole.mockReturnValue(false);
            const { PATCH } = await import("./route");

            const response = await PATCH(patchRequest({ action, id: "req-from-another-company" }));

            expect(response.status).toBe(403);
            expect(mockPrisma.inviteRequest.update).not.toHaveBeenCalled();
            expect(mockPrisma.inviteRequest.findUnique).not.toHaveBeenCalled();
        }
    );

    it("allows a genuine platform admin to reject an invite request", async () => {
        mockIsSuperAdminRole.mockReturnValue(true);
        mockPrisma.inviteRequest.update.mockResolvedValue({ id: "req-1", status: "REJECTED" });
        const { PATCH } = await import("./route");

        const response = await PATCH(patchRequest({ action: "reject-request", id: "req-1" }));

        expect(response.status).toBe(200);
        expect(mockPrisma.inviteRequest.update).toHaveBeenCalledWith({
            where: { id: "req-1" },
            data: { status: "REJECTED" },
        });
    });
});

describe("POST /api/admin/invites - bulk invite (setup wizard)", () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mockIsSuperAdminRole.mockReturnValue(false);
        mockGetServerSession.mockResolvedValue({ user: { id: "founder-1" } });
        mockPrisma.user.findUnique.mockResolvedValue({
            id: "founder-1",
            enterpriseRole: "ORG_ADMIN",
            memberships: [{ teamId: "team-1", status: "active", role: "owner" }],
        });
        mockPrisma.userInvitation.create.mockImplementation(({ data }: any) =>
            Promise.resolve({ id: `invite-${data.email}`, ...data })
        );
        mockPrisma.teamMember.findFirst.mockResolvedValue(null);
        mockPrisma.teamMember.create.mockResolvedValue({});
        mockAudit.mockResolvedValue(undefined);
    });

    it("creates one invitation per unique, lowercased email", async () => {
        const { POST } = await import("./route");

        const response = await POST(postRequest({ emails: ["Jane@Example.com", "john@example.com", "jane@example.com"] }));
        const body = await response.json();

        expect(response.status).toBe(201);
        expect(body.results).toHaveLength(2);
        expect(mockPrisma.userInvitation.create).toHaveBeenCalledTimes(2);
        expect(body.results.every((r: any) => r.ok)).toBe(true);
    });

    it("rejects an empty or all-invalid email list", async () => {
        const { POST } = await import("./route");

        const response = await POST(postRequest({ emails: ["not-an-email", "  "] }));

        expect(response.status).toBe(400);
        expect(mockPrisma.userInvitation.create).not.toHaveBeenCalled();
    });

    it("rejects a batch larger than 50 to cap blast radius", async () => {
        const { POST } = await import("./route");

        const emails = Array.from({ length: 51 }, (_, i) => `user${i}@example.com`);
        const response = await POST(postRequest({ emails }));

        expect(response.status).toBe(400);
        expect(mockPrisma.userInvitation.create).not.toHaveBeenCalled();
    });

    it("reports a per-email failure without failing the whole batch", async () => {
        mockPrisma.userInvitation.create
            .mockImplementationOnce(({ data }: any) => Promise.resolve({ id: "invite-ok", ...data }))
            .mockImplementationOnce(() => Promise.reject(new Error("db exploded")));
        const { POST } = await import("./route");

        const response = await POST(postRequest({ emails: ["ok@example.com", "bad@example.com"] }));
        const body = await response.json();

        expect(response.status).toBe(201);
        const ok = body.results.find((r: any) => r.email === "ok@example.com");
        const bad = body.results.find((r: any) => r.email === "bad@example.com");
        expect(ok.ok).toBe(true);
        expect(bad.ok).toBe(false);
        expect(bad.error).toBe("db exploded");
    });
});

describe("/api/admin/invites - the actor's role in the target team", () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mockIsSuperAdminRole.mockReturnValue(false);
        mockSendInviteEmail.mockResolvedValue(false);
        mockGetServerSession.mockResolvedValue({ user: { id: "org-admin-1" } });
        // ORG_ADMIN globally, but only a plain member of team-b.
        mockPrisma.user.findUnique.mockResolvedValue({
            id: "org-admin-1",
            enterpriseRole: "ORG_ADMIN",
            memberships: [
                { teamId: "team-b", status: "active", role: "member" },
                { teamId: "team-a", status: "active", role: "admin" },
            ],
        });
        mockPrisma.userInvitation.create.mockImplementation(({ data }: any) =>
            Promise.resolve({ id: `invite-${data.email}`, ...data })
        );
        mockPrisma.userInvitation.findMany.mockResolvedValue([]);
        mockPrisma.teamMember.findFirst.mockResolvedValue(null);
        mockPrisma.teamMember.create.mockResolvedValue({});
        mockPrisma.teamMember.update.mockResolvedValue({});
        mockAudit.mockResolvedValue(undefined);
    });

    it("refuses a single invite into a team where the actor is not owner or admin", async () => {
        const { POST } = await import("./route");

        const response = await POST(postRequest({ email: "new@example.com", teamId: "team-b" }));

        expect(response.status).toBe(403);
        expect(mockPrisma.userInvitation.create).not.toHaveBeenCalled();
        expect(mockPrisma.teamMember.create).not.toHaveBeenCalled();
    });

    it("refuses a bulk invite into a team where the actor is not owner or admin", async () => {
        const { POST } = await import("./route");

        const response = await POST(postRequest({ emails: ["new@example.com"], teamId: "team-b" }));

        expect(response.status).toBe(403);
        expect(mockPrisma.userInvitation.create).not.toHaveBeenCalled();
    });

    it("allows an invite into a team where the actor is admin", async () => {
        const { POST } = await import("./route");

        const response = await POST(postRequest({ email: "new@example.com", teamId: "team-a" }));

        expect(response.status).toBe(201);
        expect(mockPrisma.teamMember.create).toHaveBeenCalledWith({
            data: { teamId: "team-a", email: "new@example.com", role: "member", status: "invited" },
        });
    });

    it("defaults to a team the actor administers, not just the first membership", async () => {
        const { POST } = await import("./route");

        const response = await POST(postRequest({ emails: ["new@example.com"] }));

        expect(response.status).toBe(201);
        expect(mockPrisma.userInvitation.create).toHaveBeenCalledWith(
            expect.objectContaining({ data: expect.objectContaining({ teamId: "team-a" }) })
        );
    });

    it("defaults to the workspace the user has selected when they administer it", async () => {
        mockCookieGet.mockReturnValue({ value: "team-a" });
        mockPrisma.user.findUnique.mockResolvedValue({
            id: "org-admin-1",
            enterpriseRole: "ORG_ADMIN",
            memberships: [
                { teamId: "team-c", status: "active", role: "admin" },
                { teamId: "team-a", status: "active", role: "admin" },
            ],
        });
        const { POST } = await import("./route");

        const response = await POST(postRequest({ email: "new@example.com" }));

        expect(response.status).toBe(201);
        expect(mockPrisma.userInvitation.create).toHaveBeenCalledWith(
            expect.objectContaining({ data: expect.objectContaining({ teamId: "team-a" }) })
        );
        mockCookieGet.mockReset();
    });

    it("finds an existing seat regardless of email case", async () => {
        const { POST } = await import("./route");

        await POST(postRequest({ email: "Mixed@Example.com", teamId: "team-a" }));

        expect(mockPrisma.teamMember.findFirst).toHaveBeenCalledWith({
            where: { teamId: "team-a", email: { equals: "mixed@example.com", mode: "insensitive" } },
        });
    });

    it("looks a seat up literally, with _ escaped, and stores the address as typed", async () => {
        const { POST } = await import("./route");

        await POST(postRequest({ email: "a_b@example.com", teamId: "team-a" }));

        expect(mockPrisma.teamMember.findFirst).toHaveBeenCalledWith({
            where: { teamId: "team-a", email: { equals: String.raw`a\_b@example.com`, mode: "insensitive" } },
        });
        expect(mockPrisma.userInvitation.create).toHaveBeenCalledWith(
            expect.objectContaining({ data: expect.objectContaining({ email: "a_b@example.com" }) })
        );
    });

    it("lists only invitations for teams the actor administers", async () => {
        const { GET } = await import("./route");

        await GET();

        expect(mockPrisma.userInvitation.findMany).toHaveBeenCalledWith(
            expect.objectContaining({ where: { teamId: { in: ["team-a"] } } })
        );
    });

    it("refuses to revoke an invitation for a team the actor does not administer", async () => {
        mockPrisma.userInvitation.findUnique.mockResolvedValue({ id: "inv-1", teamId: "team-b" });
        const { PATCH } = await import("./route");

        const response = await PATCH(patchRequest({ id: "inv-1", status: "revoked" }));

        expect(response.status).toBe(403);
        expect(mockPrisma.userInvitation.update).not.toHaveBeenCalled();
    });

    it.each([
        ["an active member", { id: "m-1", status: "active", userId: "user-2", role: "member" }],
        ["the owner", { id: "m-1", status: "active", userId: "user-2", role: "owner" }],
        ["a founder's reserved owner seat", { id: "m-1", status: "invited", userId: null, role: "owner" }],
    ])("does not touch %s when inviting their email", async (_label, member) => {
        mockPrisma.teamMember.findFirst.mockResolvedValue(member);
        const { POST } = await import("./route");

        const response = await POST(postRequest({ email: "taken@example.com", teamId: "team-a", role: "VIEWER" }));

        expect(response.status).toBe(409);
        expect(mockPrisma.teamMember.update).not.toHaveBeenCalled();
        expect(mockPrisma.userInvitation.create).not.toHaveBeenCalled();
        expect(mockSendInviteEmail).not.toHaveBeenCalled();
    });

    it("reports an existing member as a per-email failure in a bulk invite and leaves them alone", async () => {
        mockPrisma.teamMember.findFirst.mockImplementation(({ where }: any) =>
            Promise.resolve(where.email.equals === "taken@example.com"
                ? { id: "m-1", status: "active", userId: "user-2", role: "owner" }
                : null)
        );
        const { POST } = await import("./route");

        const response = await POST(postRequest({ emails: ["taken@example.com", "new@example.com"], teamId: "team-a" }));
        const body = await response.json();

        expect(response.status).toBe(201);
        expect(body.results.find((r: any) => r.email === "taken@example.com").ok).toBe(false);
        expect(body.results.find((r: any) => r.email === "new@example.com").ok).toBe(true);
        expect(mockPrisma.teamMember.update).not.toHaveBeenCalled();
        expect(mockPrisma.userInvitation.create).toHaveBeenCalledTimes(1);
    });

    it("refreshes the role on a still-pending invited seat", async () => {
        mockPrisma.teamMember.findFirst.mockResolvedValue({ id: "m-1", status: "invited", userId: null, role: "member" });
        const { POST } = await import("./route");

        const response = await POST(postRequest({ email: "pending@example.com", teamId: "team-a", role: "VIEWER" }));

        expect(response.status).toBe(201);
        expect(mockPrisma.teamMember.update).toHaveBeenCalledWith({
            where: { id: "m-1" },
            data: { role: "viewer", status: "invited" },
        });
    });
});

describe("POST /api/admin/invites - invitation email quotas", () => {
    // Invitations already sent in the last 24 hours, by team and by address.
    let sentByTeam = 0;
    let sentToAddress = 0;

    beforeEach(() => {
        vi.clearAllMocks();
        sentByTeam = 0;
        sentToAddress = 0;
        mockIsSuperAdminRole.mockReturnValue(false);
        mockSendInviteEmail.mockResolvedValue(true);
        mockGetServerSession.mockResolvedValue({ user: { id: "owner-1" } });
        mockPrisma.user.findUnique.mockResolvedValue({
            id: "owner-1",
            enterpriseRole: "ORG_ADMIN",
            memberships: [{ teamId: "team-1", status: "active", role: "owner" }],
        });
        mockPrisma.userInvitation.count.mockImplementation(({ where }: any) =>
            Promise.resolve(where.teamId ? sentByTeam : sentToAddress)
        );
        mockPrisma.userInvitation.create.mockImplementation(({ data }: any) =>
            Promise.resolve({ id: `invite-${data.email}`, ...data })
        );
        mockPrisma.teamMember.findFirst.mockResolvedValue(null);
        mockPrisma.teamMember.create.mockResolvedValue({});
        mockAudit.mockResolvedValue(undefined);
    });

    afterEach(() => {
        mockPrisma.userInvitation.count.mockReset();
        mockPrisma.userInvitation.count.mockResolvedValue(0);
    });

    it("sends an invite while the team and the address are under their limits", async () => {
        sentByTeam = 99;
        sentToAddress = 2;
        const { POST } = await import("./route");

        const response = await POST(postRequest({ email: "new@example.com" }));

        expect(response.status).toBe(201);
        expect(mockSendInviteEmail).toHaveBeenCalledTimes(1);
    });

    it("refuses a single invite once the team has used its daily budget", async () => {
        sentByTeam = 100;
        const { POST } = await import("./route");

        const response = await POST(postRequest({ email: "new@example.com" }));

        expect(response.status).toBe(429);
        expect(mockPrisma.userInvitation.create).not.toHaveBeenCalled();
        expect(mockSendInviteEmail).not.toHaveBeenCalled();
    });

    it("counts every invitation the team created in the last day, whatever its status", async () => {
        const { POST } = await import("./route");

        await POST(postRequest({ email: "new@example.com" }));

        const teamQuery = mockPrisma.userInvitation.count.mock.calls.find(([arg]: any) => arg.where.teamId)?.[0];
        expect(teamQuery.where).toEqual({ teamId: "team-1", createdAt: { gte: expect.any(Date) } });
        // A revoked invitation still sent an email, so revoking must not hand the budget back.
        expect(teamQuery.where.status).toBeUndefined();
    });

    it("refuses the whole bulk batch when it would exceed what is left of the budget", async () => {
        sentByTeam = 98;
        const { POST } = await import("./route");

        const response = await POST(postRequest({ emails: ["a@example.com", "b@example.com", "c@example.com"] }));
        const body = await response.json();

        expect(response.status).toBe(429);
        expect(body.error).toContain("2");
        expect(mockPrisma.userInvitation.create).not.toHaveBeenCalled();
        expect(mockSendInviteEmail).not.toHaveBeenCalled();
    });

    it("lets a new team's first bulk batch of 50 through", async () => {
        const { POST } = await import("./route");

        const emails = Array.from({ length: 50 }, (_, i) => `teammate${i}@example.com`);
        const response = await POST(postRequest({ emails }));

        expect(response.status).toBe(201);
        expect(mockSendInviteEmail).toHaveBeenCalledTimes(50);
    });

    it("refuses a single invite to an address that already got its daily limit, from any team", async () => {
        sentToAddress = 3;
        const { POST } = await import("./route");

        const response = await POST(postRequest({ email: "Victim@Example.com" }));

        expect(response.status).toBe(429);
        expect(mockPrisma.userInvitation.count).toHaveBeenCalledWith({
            where: { email: "victim@example.com", createdAt: { gte: expect.any(Date) } },
        });
        expect(mockPrisma.userInvitation.create).not.toHaveBeenCalled();
        expect(mockSendInviteEmail).not.toHaveBeenCalled();
    });

    it("reports an address at its daily limit as a per-email failure in a bulk invite", async () => {
        mockPrisma.userInvitation.count.mockImplementation(({ where }: any) =>
            Promise.resolve(where.teamId ? 0 : where.email === "victim@example.com" ? 3 : 0)
        );
        const { POST } = await import("./route");

        const response = await POST(postRequest({ emails: ["victim@example.com", "fresh@example.com"] }));
        const body = await response.json();

        expect(response.status).toBe(201);
        expect(body.results.find((r: any) => r.email === "victim@example.com")).toMatchObject({ ok: false });
        expect(body.results.find((r: any) => r.email === "fresh@example.com")).toMatchObject({ ok: true });
        expect(mockSendInviteEmail).toHaveBeenCalledTimes(1);
        expect(mockSendInviteEmail).toHaveBeenCalledWith("fresh@example.com", expect.any(String));
    });
});

describe("POST /api/admin/invites - paid seats", () => {
    const full = { enforced: true, fits: false, paidSeats: 3, used: 3, needed: 4 };
    const roomy = { enforced: true, fits: true, paidSeats: 5, used: 3, needed: 4 };

    beforeEach(() => {
        vi.clearAllMocks();
        mockIsSuperAdminRole.mockReturnValue(false);
        mockGetServerSession.mockResolvedValue({ user: { id: "owner-1" } });
        mockPrisma.user.findUnique.mockResolvedValue({
            id: "owner-1",
            enterpriseRole: "ORG_ADMIN",
            memberships: [{ teamId: "team-1", status: "active", role: "owner" }],
        });
        mockPrisma.userInvitation.create.mockImplementation(({ data }: any) =>
            Promise.resolve({ id: `invite-${data.email}`, ...data })
        );
        mockPrisma.teamMember.findFirst.mockResolvedValue(null);
        mockPrisma.teamMember.findMany.mockResolvedValue([]);
        mockPrisma.teamMember.create.mockResolvedValue({});
        mockAudit.mockResolvedValue(undefined);
    });

    afterEach(() => {
        mockCheckSeats.mockResolvedValue({ enforced: false, fits: true, paidSeats: 0, used: 0, needed: 1 });
    });

    it("refuses a single invite with 402 when every paid seat is in use", async () => {
        mockCheckSeats.mockResolvedValue(full);
        const { POST } = await import("./route");

        const response = await POST(postRequest({ email: "new@example.com" }));

        expect(response.status).toBe(402);
        expect((await response.json()).code).toBe("SEATS_FULL");
        expect(mockPrisma.userInvitation.create).not.toHaveBeenCalled();
        expect(mockCheckSeats).toHaveBeenCalledWith("team-1", 1);
    });

    it("lets a human caller in without a seat", async () => {
        mockCheckSeats.mockResolvedValue(full);
        const { POST } = await import("./route");

        const response = await POST(postRequest({ email: "caller@example.com", role: "CALLER" }));

        expect(response.status).toBe(201);
        expect(mockCheckSeats).not.toHaveBeenCalled();
    });

    it("refuses a whole bulk list that needs more seats than are free, sending none", async () => {
        mockCheckSeats.mockResolvedValue(full);
        const { POST } = await import("./route");

        const response = await POST(postRequest({ emails: ["a@example.com", "b@example.com"] }));

        expect(response.status).toBe(402);
        expect(mockPrisma.userInvitation.create).not.toHaveBeenCalled();
        expect(mockCheckSeats).toHaveBeenCalledWith("team-1", 2);
    });

    it("counts only people not already on the team against the free seats", async () => {
        mockCheckSeats.mockResolvedValue(roomy);
        mockPrisma.teamMember.findMany.mockResolvedValue([{ email: "A@example.com" }]);
        const { POST } = await import("./route");

        const response = await POST(postRequest({ emails: ["a@example.com", "b@example.com"] }));

        expect(response.status).toBe(201);
        expect(mockCheckSeats).toHaveBeenCalledWith("team-1", 1);
    });
});
