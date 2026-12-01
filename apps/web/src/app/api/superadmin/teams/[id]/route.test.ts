import { beforeEach, describe, expect, it, vi } from "vitest";

const { actor, audit, db } = vi.hoisted(() => ({
    actor: vi.fn(),
    audit: vi.fn(),
    db: { team: { findUnique: vi.fn(), update: vi.fn() }, organizationPolicy: { findUnique: vi.fn(), upsert: vi.fn() }, edgeNode: { findUnique: vi.fn() }, $executeRaw: vi.fn() },
}));
vi.mock("@/lib/superadmin/actor", () => ({ getSuperAdminActor: actor, auditSuperAdmin: audit }));
vi.mock("@/lib/db", () => ({ prisma: db }));
vi.mock("@/lib/hiddenFeaturesReadiness", () => ({ resolveEnabledFeatureKeys: async () => [] }));

import { GET, PUT } from "./route";

const params = { params: Promise.resolve({ id: "team-a" }) };
const put = (body: unknown) => PUT(new Request("http://localhost/", { method: "PUT", body: JSON.stringify(body) }) as never, params);

describe("superadmin: the paid masking add-on for one team", () => {
    beforeEach(() => {
        vi.clearAllMocks();
        actor.mockResolvedValue({ id: "admin" });
        db.team.findUnique.mockResolvedValue({ id: "team-a", name: "A", credits: 1, enabledFeatures: null });
        db.organizationPolicy.findUnique.mockResolvedValue({ maxAgents: 5, aiMaskingPurchased: false, maskAiPersonalData: false, edgeNodePurchased: true, edgeNodeEndsAt: new Date(0) });
        db.edgeNode.findUnique.mockResolvedValue({ revokedAt: null });
    });

    it("is refused without a superadmin sign-in", async () => {
        actor.mockResolvedValue(null);
        expect((await put({ aiMaskingPurchased: true })).status).toBe(401);
        expect(db.organizationPolicy.upsert).not.toHaveBeenCalled();
    });

    it("grants it to that team only, without switching masking on, and records it", async () => {
        expect((await put({ aiMaskingPurchased: true })).status).toBe(200);
        expect(db.organizationPolicy.upsert).toHaveBeenCalledExactlyOnceWith({
            where: { organizationId: "team-a" },
            create: { organizationId: "team-a", aiMaskingPurchased: true, aiMaskingEndsAt: null },
            update: { aiMaskingPurchased: true, aiMaskingEndsAt: null },
        });
        expect(audit.mock.calls[0]![1]).toBe("TEAM_ADD_ONS_SET");
    });

    it("grants the edge node separately from masking", async () => {
        await put({ edgeNodePurchased: true });
        expect(db.organizationPolicy.upsert.mock.calls[0]![0].update).toEqual({ edgeNodePurchased: true, edgeNodeEndsAt: null });
        expect((await put({ edgeNodePurchased: 1 })).status).toBe(400);
    });

    it("removing it does not switch masking off", async () => {
        await put({ aiMaskingPurchased: false });
        expect(db.organizationPolicy.upsert.mock.calls[0]![0].update).toEqual({ aiMaskingPurchased: false });
    });

    it("saving limits changes neither, and only true or false is accepted", async () => {
        await put({ policy: { maxAgents: 7, aiMaskingPurchased: true, maskAiPersonalData: true } });
        expect(db.organizationPolicy.upsert.mock.calls[0]![0].update).toEqual({ maxAgents: 7 });
        expect((await put({ aiMaskingPurchased: "yes" })).status).toBe(400);
    });

    it("shows both, apart from the limits", async () => {
        const state = await (await GET(new Request("http://localhost/") as never, params)).json();
        expect(state.aiMasking).toEqual({ purchased: false, on: false, endsAt: null });
        expect(state.edgeNode).toEqual({ purchased: true, on: true, endsAt: new Date(0).toISOString() });
        expect(db.organizationPolicy.findUnique.mock.calls[0]![0].select).not.toHaveProperty("aiMaskingPurchased");
    });
});
