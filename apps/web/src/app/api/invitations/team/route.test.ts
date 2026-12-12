import { beforeEach, describe, expect, it, vi } from "vitest";

// A small in-memory database, so an invitation written by the route is the one sign-up reads back.
const { db, mockPrisma, mockContext, mockSend, mockSession } = vi.hoisted(() => {
    const db = { user: [] as any[], team: [] as any[], teamMember: [] as any[], userInvitation: [] as any[] };

    const matches = (row: any, where: any = {}): boolean =>
        Object.entries(where).every(([key, want]: [string, any]) => {
            const have = row[key];
            if (want === null || typeof want !== "object" || want instanceof Date) return have === want;
            if ("equals" in want) return String(have).toLowerCase() === String(want.equals).replace(/\\(.)/g, "$1").toLowerCase();
            if ("not" in want) return have !== want.not;
            if ("in" in want) return want.in.map((v: string) => v.toLowerCase()).includes(String(have).toLowerCase());
            if ("gt" in want) return have > want.gt;
            if ("gte" in want) return have >= want.gte;
            throw new Error(`Unhandled filter on ${key}`);
        });

    const table = (name: keyof typeof db) => {
        const withRelations = (row: any) => row && ({
            ...row,
            ...(name === "user" ? { memberships: db.teamMember.filter((m) => m.userId === row.id) } : {}),
            ...(name === "userInvitation" ? { team: db.team.find((t) => t.id === row.teamId) } : {}),
        });
        const find = (where: any) => db[name].filter((row) => matches(row, where));
        return {
            findUnique: async ({ where }: any) => withRelations(find(where)[0]) ?? null,
            findFirst: async ({ where }: any) => withRelations(find(where).at(-1)) ?? null,
            findMany: async ({ where }: any = {}) => find(where).map(withRelations),
            count: async ({ where }: any = {}) => find(where).length,
            create: async ({ data }: any) => {
                const { members, settings, ...fields } = data;
                const row = { id: `${name}-${db[name].length + 1}`, status: "pending", createdAt: new Date(), userId: null, ...fields };
                db[name].push(row);
                if (members) db.teamMember.push({ id: `member-of-${row.id}`, teamId: row.id, ...members.create });
                return withRelations(row);
            },
            update: async ({ where, data }: any) => withRelations(Object.assign(find(where)[0], data)),
            updateMany: async ({ where, data }: any) => {
                const rows = find(where);
                rows.forEach((row) => Object.assign(row, data));
                return { count: rows.length };
            },
        };
    };

    const mockPrisma: any = {
        user: table("user"),
        team: table("team"),
        teamMember: table("teamMember"),
        userInvitation: table("userInvitation"),
        $queryRaw: async () => [],
    };
    mockPrisma.$transaction = async (run: any) => run(mockPrisma);
    return { db, mockPrisma, mockContext: vi.fn(), mockSend: vi.fn(), mockSession: vi.fn() };
});

vi.mock("@/lib/db", () => ({ prisma: mockPrisma }));
vi.mock("@/lib/auth", () => ({ getCurrentContext: mockContext, authOptions: {} }));
vi.mock("next-auth", () => ({ getServerSession: mockSession }));
vi.mock("@/lib/userAccess", () => ({ forgetUserAccess: vi.fn() }));
vi.mock("@/modules/audit/auditService", () => ({ AuditService: { log: vi.fn() } }));
vi.mock("@/lib/teamSeats", () => ({
    SEATS_FULL_MESSAGE: "All paid seats are in use.",
    checkSeatsAvailable: vi.fn().mockResolvedValue({ enforced: false, fits: true, paidSeats: 0, used: 0, needed: 1 }),
}));
vi.mock("@/lib/email/smtpClient", () => ({ sendViaSMTP: mockSend }));
vi.mock("@/lib/sso/oidc", () => ({ isSsoEnforcedForEmail: async () => false }));
vi.mock("@/lib/referrals", () => ({ bindTeamReferral: vi.fn(), usableReferralClickId: async () => null }));

import { POST } from "./route";
import { GET as preview, POST as accept } from "../accept/route";
import { provisionUserTeam } from "@/lib/passwordOnboarding";
import { syncGoogleUserToApp } from "@/lib/googleOnboarding";
import { checkSeatsAvailable } from "@/lib/teamSeats";
import { accountCanJoin } from "@/lib/teamInvites";

const NEW = "new.hire@acme.test";

function invite(emails: string[], role = "SALES_USER") {
    return POST(new Request("http://localhost/api/invitations/team", {
        method: "POST",
        body: JSON.stringify({ emails, role }),
    }) as any);
}

function actingAs(teamRole: string) {
    db.teamMember.find((m) => m.userId === "actor")!.role = teamRole;
}

beforeEach(() => {
    vi.clearAllMocks();
    Object.values(db).forEach((rows) => rows.splice(0));
    db.team.push({ id: "team-a", name: "Acme" });
    // A self-signup founder: owner of the team, but only the default global role.
    db.user.push({ id: "actor", email: "owner@acme.test", enterpriseRole: "SALES_USER" });
    db.teamMember.push({ id: "m-actor", teamId: "team-a", userId: "actor", email: "owner@acme.test", role: "owner", status: "active" });
    mockContext.mockResolvedValue({ userId: "actor", teamId: "team-a" });
});

describe("an invited person joins the inviting team", () => {
    it("after password sign-up", async () => {
        const { results } = await (await invite([NEW])).json();
        expect(results).toEqual([expect.objectContaining({ email: NEW, ok: true })]);
        db.user.push({ id: "hire", email: NEW, memberships: [] });

        await provisionUserTeam(NEW);

        expect(db.teamMember.filter((m) => m.email === NEW)).toEqual([
            expect.objectContaining({ teamId: "team-a", userId: "hire", status: "active", role: "member" }),
        ]);
        expect(db.team).toHaveLength(1);
    });

    it("after Google sign-up from the invite link", async () => {
        const { results } = await (await invite([NEW], "VIEWER")).json();
        const inviteToken = new URL(results[0].inviteLink).searchParams.get("token")!;

        await syncGoogleUserToApp({ email: NEW, inviteToken });

        expect(db.teamMember.filter((m) => m.email === NEW)).toEqual([
            expect.objectContaining({ teamId: "team-a", status: "active", role: "viewer" }),
        ]);
        expect(db.userInvitation[0].status).toBe("accepted");
    });

    it("reuses the seat of a member left pending by the old invite", async () => {
        db.teamMember.push({ id: "stuck", teamId: "team-a", userId: null, email: NEW, role: "member", status: "invited" });

        const { results } = await (await invite([NEW])).json();

        expect(results[0].ok).toBe(true);
        expect(db.teamMember.filter((m) => m.email === NEW)).toHaveLength(1);
        expect(checkSeatsAvailable).not.toHaveBeenCalled();
    });
});

describe("who may invite", () => {
    it.each([
        ["owner", "ORG_ADMIN", 201],
        ["owner", "SALES_USER", 201],
        ["admin", "SALES_USER", 201],
        ["admin", "VIEWER", 201],
        ["admin", "CALLER", 201],
        ["admin", "ORG_ADMIN", 403],
        ["member", "SALES_USER", 403],
        ["viewer", "VIEWER", 403],
    ])("a team %s inviting %s gets %i", async (teamRole, role, status) => {
        actingAs(teamRole);

        expect((await invite([NEW], role)).status).toBe(status);
    });

    it("never hands out a platform role", async () => {
        expect((await invite([NEW], "SYSTEM_ADMIN")).status).toBe(400);
        expect(db.userInvitation).toHaveLength(0);
    });
});

// An existing account, signed in, with or without a team of its own.
function account(enterpriseRole: string, ownTeam = true) {
    db.user.push({ id: "other", email: NEW, emailVerified: new Date(), enterpriseRole });
    if (ownTeam) db.teamMember.push({ id: "m-other", teamId: "team-b", userId: "other", email: NEW, role: "owner", status: "active" });
    mockSession.mockResolvedValue({ user: { id: "other" } });
}

async function inviteToken(role = "SALES_USER") {
    const { results } = await (await invite([NEW], role)).json();
    return new URL(results[0].inviteLink).searchParams.get("token")!;
}

function join(token: string) {
    return accept(new Request("http://localhost/api/invitations/accept", {
        method: "POST",
        body: JSON.stringify({ token }),
    }) as any);
}

const seat = () => db.teamMember.find((m) => m.teamId === "team-a" && m.email === NEW)!;

describe("an existing account accepting an invitation", () => {
    it("joins the inviting team, keeps its account role and opens that workspace", async () => {
        account("SALES_USER");

        const res = await join(await inviteToken("ORG_ADMIN"));

        expect(res.status).toBe(200);
        expect(res.headers.get("set-cookie")).toContain("convo-workspace-id=team-a");
        expect(res.headers.get("set-cookie")).not.toContain("HttpOnly");
        expect(seat()).toMatchObject({ userId: "other", status: "active", role: "admin" });
        expect(db.user.find((u) => u.id === "other")!.enterpriseRole).toBe("SALES_USER");
    });

    it("takes the invited role when it has no other team", async () => {
        account("ORG_ADMIN", false);

        await join(await inviteToken("VIEWER"));

        expect(db.user.find((u) => u.id === "other")!.enterpriseRole).toBe("VIEWER");
    });

    it.each([
        ["ORG_ADMIN", "SALES_USER"],
        ["CALLER", "SALES_USER"],
        ["SALES_USER", "CALLER"],
        ["SYSTEM_ADMIN", "SALES_USER"],
    ])("is not invited when the account is %s and the role %s", async (accountRole, role) => {
        account(accountRole);

        const { results } = await (await invite([NEW], role)).json();

        expect(results[0]).toEqual({ email: NEW, ok: false, error: expect.stringContaining("can't be invited") });
        expect(db.userInvitation).toHaveLength(0);
    });

    it("counts a deactivated membership, which could be reactivated, as another team", async () => {
        account("SALES_USER");
        db.teamMember.find((m) => m.id === "m-other")!.status = "deactivated";

        const { results } = await (await invite([NEW], "CALLER")).json();

        expect(results[0].ok).toBe(false);
    });

    it("refuses an account whose role changed after the invitation", async () => {
        account("SALES_USER");
        const token = await inviteToken();
        db.user.find((u) => u.id === "other")!.enterpriseRole = "ORG_ADMIN";

        expect((await join(token)).status).toBe(409);
        expect(seat().status).toBe("invited");
        expect(db.userInvitation[0].status).toBe("pending");
    });

    it("checks the role as it stands once the account is locked", async () => {
        account("SALES_USER");
        const token = await inviteToken();
        const lock = vi.spyOn(mockPrisma, "$queryRaw").mockImplementationOnce(async () => {
            db.user.find((u) => u.id === "other")!.enterpriseRole = "ORG_ADMIN";
            return [];
        });

        expect((await join(token)).status).toBe(409);
        lock.mockRestore();
        expect(seat().status).toBe("invited");
    });

    it("succeeds when another request joined while this one waited", async () => {
        account("SALES_USER");
        const token = await inviteToken();
        const lock = vi.spyOn(mockPrisma, "$queryRaw").mockImplementationOnce(async () => {
            Object.assign(seat(), { userId: "other", status: "active" });
            return [];
        });

        expect((await join(token)).status).toBe(200);
        lock.mockRestore();
    });

    it("refuses an older link once a newer invitation exists", async () => {
        account("SALES_USER");
        const token = await inviteToken("ORG_ADMIN");
        // The admin page's single invite leaves the earlier link pending.
        db.userInvitation.push({ ...db.userInvitation[0], id: "newer", tokenHash: "other-hash", role: "VIEWER", createdAt: new Date(Date.now() + 1000) });

        expect((await join(token)).status).toBe(409);
        expect(seat().status).toBe("invited");
    });

    it("lets a workspace role join only with that same role", () => {
        expect(accountCanJoin("SALES_MANAGER", "SALES_MANAGER", true)).toBe(true);
        expect(accountCanJoin("COMPLIANCE_OFFICER", "SALES_USER", true)).toBe(false);
        expect(accountCanJoin("SYSTEM_ADMIN", "SYSTEM_ADMIN", true)).toBe(false);
    });

    it("refuses someone signed in with a different address", async () => {
        account("SALES_USER");
        const token = await inviteToken();
        mockSession.mockResolvedValue({ user: { id: "actor" } });

        expect((await join(token)).status).toBe(403);
        expect(seat().status).toBe("invited");
    });

    it("asks a signed-out visitor to sign in", async () => {
        account("SALES_USER");
        const token = await inviteToken();
        mockSession.mockResolvedValue(null);

        expect((await join(token)).status).toBe(401);
    });

    it("reports success when the same person follows a used link", async () => {
        account("SALES_USER");
        const token = await inviteToken();
        await join(token);

        expect((await join(token)).status).toBe(200);
        mockSession.mockResolvedValue({ user: { id: "actor" } });
        expect((await join(token)).status).toBe(400);
    });

    it("shows a password account as joined after sign-in applied the invitation", async () => {
        account("SALES_USER", false);
        const token = await inviteToken();
        await provisionUserTeam(NEW);

        const url = `http://localhost/api/invitations/accept?token=${token}`;
        const shown = await preview(Object.assign(new Request(url), { nextUrl: new URL(url) }) as any);

        expect(await shown.json()).toEqual({ valid: false, joinedTeam: "Acme" });
        expect((await join(token)).status).toBe(200);
    });
});

describe("replacing and checking invitations", () => {
    it("stops the earlier link when someone is invited again", async () => {
        await invite([NEW], "ORG_ADMIN");
        await invite([NEW], "SALES_USER");

        expect(db.userInvitation.map((i) => [i.role, i.status])).toEqual([["ORG_ADMIN", "revoked"], ["SALES_USER", "pending"]]);
    });

    it("leaves a pending admin invitation alone when an admin re-invites the address", async () => {
        await invite([NEW], "ORG_ADMIN");
        actingAs("admin");

        const { results } = await (await invite([NEW])).json();

        expect(results[0]).toEqual({ email: NEW, ok: false, error: expect.stringContaining("Only an owner") });
        expect(db.teamMember.find((m) => m.email === NEW)!.role).toBe("admin");
    });

    it("needs a free seat to turn a pending caller into a paid role", async () => {
        await invite([NEW], "CALLER");
        vi.mocked(checkSeatsAvailable).mockResolvedValueOnce({ enforced: true, fits: false, paidSeats: 1, used: 1, needed: 2 });

        expect((await invite([NEW], "SALES_USER")).status).toBe(402);
    });

    it("refuses text that is more than one address", async () => {
        const { results } = await (await invite(["a@x.test,b@y.test"])).json();

        expect(results[0].ok).toBe(false);
        expect(db.userInvitation).toHaveLength(0);
    });

    it("leaves a seat alone when it is claimed while being invited again", async () => {
        await invite([NEW]);
        const row = db.teamMember.find((m) => m.email === NEW)!;
        const race = vi.spyOn(mockPrisma, "$transaction").mockImplementationOnce(async (run: any) => {
            Object.assign(row, { userId: "hire", status: "active" });
            return run(mockPrisma);
        });

        const { results } = await (await invite([NEW], "ORG_ADMIN")).json();
        race.mockRestore();

        expect(results[0]).toEqual({ email: NEW, ok: false, error: "Already a member of this team" });
        expect(row).toMatchObject({ status: "active", role: "member" });
    });

    it("does not pass database errors on to the inviter", async () => {
        const create = vi.spyOn(mockPrisma.userInvitation, "create").mockRejectedValueOnce(new Error("db exploded"));

        const { results } = await (await invite([NEW])).json();
        create.mockRestore();

        expect(results[0]).toEqual({ email: NEW, ok: false, error: "Couldn't create this invitation. Try again." });
    });

    it("reports the email as not sent when the mail server rejects it", async () => {
        vi.stubEnv("SMTP_HOST", "smtp.test");
        vi.stubEnv("SMTP_USER", "user");
        vi.stubEnv("SMTP_PASSWORD", "test-password");
        mockSend.mockResolvedValue({ success: false, error: "rejected" });

        const { results } = await (await invite([NEW])).json();
        vi.unstubAllEnvs();

        expect(results[0]).toEqual(expect.objectContaining({ ok: true, emailed: false }));
        expect(results[0].inviteLink).toContain("token=");
    });
});
