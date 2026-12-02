import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ actor: vi.fn(), audit: vi.fn(), mail: vi.fn(), policies: [] as any[], nodes: [] as any[], members: vi.fn(), notify: vi.fn(), failNode: false }));

// Evaluates the real where clauses, so a missing condition changes what happens instead of passing unnoticed.
function matches(row: any, where: any): boolean {
    return Object.entries(where).every(([key, cond]: [string, any]) => {
        const v = row[key];
        if (cond === null || typeof cond !== "object") return v === cond;
        if (cond instanceof Date) return v instanceof Date && v.getTime() === cond.getTime();
        if ("not" in cond) return v !== cond.not;
        return v !== null && v <= cond.lte;
    });
}
const updateMany = (rows: () => any[]) => async ({ where, data }: any) => {
    const found = rows().filter((r) => matches(r, where));
    found.forEach((r) => Object.assign(r, data));
    return { count: found.length };
};
vi.mock("@/lib/superadmin/actor", () => ({ getSuperAdminActor: h.actor, auditSuperAdmin: h.audit }));
vi.mock("@/lib/email/smtpClient", () => ({ sendViaSMTP: h.mail }));
vi.mock("@/lib/db", () => {
    const prisma = {
        team: { findUnique: async ({ where }: any) => (where.id.startsWith("team-") ? { name: "Acme <b>" } : null) },
        organizationPolicy: {
            findUnique: async ({ where }: any) => h.policies.find((p) => p.organizationId === where.organizationId) ?? null,
            updateMany: updateMany(() => h.policies),
        },
        edgeNode: {
            findUnique: async ({ where }: any) => h.nodes.find((n) => n.teamId === where.teamId) ?? null,
            updateMany: async (args: any) => {
                if (h.failNode) throw new Error("db");
                return updateMany(() => h.nodes)(args);
            },
        },
        teamMember: { findMany: h.members },
        notification: { create: h.notify },
        // Rolls back like the database does.
        $transaction: async (work: any) => {
            const saved = structuredClone([h.policies, h.nodes]);
            try {
                return await work(prisma);
            } catch (error) {
                [h.policies, h.nodes] = saved as [any[], any[]];
                throw error;
            }
        },
    };
    return { prisma };
});

import { POST } from "../../src/app/api/superadmin/teams/[id]/add-ons/route";

const DAY = 86400_000;
const post = (addOn: unknown, action: unknown, id = "team-a") =>
    POST(new Request("http://localhost/", { method: "POST", body: JSON.stringify({ addOn, action }) }) as never, { params: Promise.resolve({ id }) });
const policy = (id = "team-a") => h.policies.find((p) => p.organizationId === id);
const node = (id = "team-a") => h.nodes.find((n) => n.teamId === id);
const newPolicy = (organizationId: string) => ({ organizationId, aiMaskingPurchased: true, maskAiPersonalData: true, aiMaskingEndsAt: null, edgeNodePurchased: true, edgeNodeEndsAt: null });

beforeEach(() => {
    vi.useFakeTimers({ now: new Date("2026-12-02T06:00:00Z"), toFake: ["Date"] });
    vi.clearAllMocks();
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    h.failNode = false;
    h.actor.mockResolvedValue({ id: "root", email: "root@example.com", enterpriseRole: "SYSTEM_ADMIN" });
    h.mail.mockReset().mockResolvedValue({ success: true });
    h.notify.mockReset().mockResolvedValue({});
    h.members.mockReset().mockResolvedValue([{ user: { id: "u1", email: "owner@example.com" } }, { user: { id: "u2", email: "admin@example.com" } }]);
    h.policies = [newPolicy("team-a"), newPolicy("team-b")];
    h.nodes = [{ teamId: "team-a", revokedAt: null, status: "ONLINE" }, { teamId: "team-b", revokedAt: null, status: "ONLINE" }];
});

describe.each([["aiMasking", "aiMaskingEndsAt"], ["edgeNode", "edgeNodeEndsAt"]])("ending %s", (addOn, field) => {
    const other = field === "aiMaskingEndsAt" ? "edgeNodeEndsAt" : "aiMaskingEndsAt";

    it.each(["notice", "cancel", "switchOff"])("refuses %s without a superadmin sign-in", async (action) => {
        h.actor.mockResolvedValue(null);
        policy()[field] = new Date(Date.now() - DAY);
        expect((await post(addOn, action)).status).toBe(401);
        expect(policy()).toMatchObject({ aiMaskingPurchased: true, maskAiPersonalData: true, edgeNodePurchased: true });
        expect(h.mail).not.toHaveBeenCalled();
    });

    it("notice sets a date 14 days away for that team and add-on only, and stops nothing", async () => {
        const res = await post(addOn, "notice");
        expect(res.status).toBe(200);
        expect(await res.json()).toMatchObject({ emailed: 2 });
        expect(policy()[field]).toEqual(new Date(Date.now() + 14 * DAY));
        expect(policy()[other]).toBeNull();
        expect(policy()).toMatchObject({ aiMaskingPurchased: true, maskAiPersonalData: true, edgeNodePurchased: true });
        expect(node().revokedAt).toBeNull();
        expect(policy("team-b")).toEqual(newPolicy("team-b"));
        expect(h.audit.mock.calls[0]![3]).toMatchObject({ teamId: "team-a", addOn, action: "notice", emailed: 2 });
    });

    it("tells active owners and admins by email and in the app, with the date and what happens to their data", async () => {
        await post(addOn, "notice");
        expect(h.members.mock.calls[0]![0].where).toEqual({ teamId: "team-a", status: "active", role: { in: ["owner", "admin"] }, userId: { not: null } });
        expect(h.mail.mock.calls.map((c) => c[1].to)).toEqual(["owner@example.com", "admin@example.com"]);
        const sent = h.mail.mock.calls[0]![1];
        expect(sent.text).toContain("16 December 2026");
        expect(sent.text).toContain(addOn === "aiMasking" ? "no longer replaced with placeholders" : "node is disconnected");
        expect(sent.html).not.toContain("<b>");
        // Replies to the sender may go unread, so customers are sent to the contact form.
        expect(sent.text).toContain("https://craftmyfunnel.live/contact");
        expect(sent.text).not.toMatch(/reply to this email/i);
        expect(h.notify.mock.calls.map((c) => c[0].data.userId)).toEqual(["u1", "u2"]);
    });

    it.each<[string, () => void]>([
        ["every email is refused", () => h.mail.mockResolvedValue({ success: false, error: "down" })],
        ["the team has no owner or admin", () => h.members.mockResolvedValue([])],
    ])("starts no notice when %s", async (_name, arrange) => {
        arrange();
        expect((await post(addOn, "notice")).status).toBe(502);
        expect(policy()[field]).toBeNull();
        expect(h.audit).not.toHaveBeenCalled();
    });

    it("starts no notice when the members cannot be read", async () => {
        h.members.mockRejectedValue(new Error("db"));
        await expect(post(addOn, "notice")).rejects.toThrow("db");
        expect(policy()[field]).toBeNull();
    });

    it("still counts when one of two emails is refused, or the in-app copy fails", async () => {
        h.mail.mockResolvedValueOnce({ success: false });
        h.notify.mockRejectedValue(new Error("db"));
        expect(await (await post(addOn, "notice")).json()).toMatchObject({ emailed: 1 });
        expect(policy()[field]).not.toBeNull();
    });

    it("a second notice neither emails again nor moves the date", async () => {
        await post(addOn, "notice");
        const first = policy()[field];
        vi.setSystemTime(Date.now() + DAY);
        expect((await post(addOn, "notice")).status).toBe(409);
        expect(policy()[field]).toEqual(first);
        expect(h.mail).toHaveBeenCalledTimes(2);
    });

    it("cannot be switched off without a notice, or before it has run out", async () => {
        expect((await post(addOn, "switchOff")).status).toBe(409);
        await post(addOn, "notice");
        h.mail.mockClear();
        vi.setSystemTime(Date.now() + 14 * DAY - 1);
        expect((await post(addOn, "switchOff")).status).toBe(409);
        expect(policy()).toMatchObject({ aiMaskingPurchased: true, maskAiPersonalData: true, edgeNodePurchased: true });
        expect(node().revokedAt).toBeNull();
        expect(h.mail).not.toHaveBeenCalled();
    });

    it("the other add-on's notice does not allow it", async () => {
        policy()[other] = new Date(Date.now() - DAY);
        expect((await post(addOn, "switchOff")).status).toBe(409);
    });

    it("switches off only that add-on, only for that team, and tells its admins", async () => {
        await post(addOn, "notice");
        await post(addOn, "notice", "team-b");
        vi.setSystemTime(Date.now() + 14 * DAY);
        h.mail.mockClear();
        expect((await post(addOn, "switchOff")).status).toBe(200);
        expect(policy()).toMatchObject(addOn === "aiMasking"
            ? { aiMaskingPurchased: false, maskAiPersonalData: false, edgeNodePurchased: true }
            : { aiMaskingPurchased: true, maskAiPersonalData: true, edgeNodePurchased: false });
        expect(policy()[field]).toBeNull();
        expect(node().status).toBe(addOn === "edgeNode" ? "REVOKED" : "ONLINE");
        expect(node().revokedAt === null).toBe(addOn !== "edgeNode");
        expect(policy("team-b")).toMatchObject({ aiMaskingPurchased: true, maskAiPersonalData: true, edgeNodePurchased: true });
        expect(node("team-b").status).toBe("ONLINE");
        expect(h.mail).toHaveBeenCalledTimes(2);
        expect((await post(addOn, "switchOff")).status).toBe(409);
    });

    it("cancelling stops the clock, so it cannot be switched off later", async () => {
        await post(addOn, "notice");
        expect((await post(addOn, "cancel")).status).toBe(200);
        expect(policy()[field]).toBeNull();
        vi.setSystemTime(Date.now() + 30 * DAY);
        expect((await post(addOn, "switchOff")).status).toBe(409);
        expect((await post(addOn, "cancel")).status).toBe(409);
    });
});

it("a team that has neither bought nor switched on the add-on gets no notice", async () => {
    Object.assign(policy(), { aiMaskingPurchased: false, maskAiPersonalData: false, edgeNodePurchased: false });
    node().revokedAt = new Date();
    expect((await post("aiMasking", "notice")).status).toBe(409);
    expect((await post("edgeNode", "notice")).status).toBe(409);
    expect(h.mail).not.toHaveBeenCalled();
});

it("an add-on still running after its grant was removed can be given notice and switched off", async () => {
    Object.assign(policy(), { aiMaskingPurchased: false, edgeNodePurchased: false });
    for (const addOn of ["aiMasking", "edgeNode"]) expect((await post(addOn, "notice")).status).toBe(200);
    vi.setSystemTime(Date.now() + 14 * DAY);
    for (const addOn of ["aiMasking", "edgeNode"]) expect((await post(addOn, "switchOff")).status).toBe(200);
    expect(policy().maskAiPersonalData).toBe(false);
    expect(node().status).toBe("REVOKED");
});

it("if the node cannot be disconnected, nothing is switched off and no one is told it was", async () => {
    await post("edgeNode", "notice");
    vi.setSystemTime(Date.now() + 14 * DAY);
    h.mail.mockClear();
    h.failNode = true;
    await expect(post("edgeNode", "switchOff")).rejects.toThrow("db");
    expect(policy()).toMatchObject({ edgeNodePurchased: true });
    expect(policy().edgeNodeEndsAt).not.toBeNull();
    expect(h.mail).not.toHaveBeenCalled();
});

it.each([["aiMasking", "delete"], ["credits", "notice"], [undefined, undefined], ["aiMasking", "toString"], ["aiMasking", "constructor"]])("refuses %s / %s", async (addOn, action) => {
    expect((await post(addOn, action)).status).toBe(400);
});

it("answers 404 for an unknown team", async () => {
    expect((await post("aiMasking", "notice", "nobody")).status).toBe(404);
});
