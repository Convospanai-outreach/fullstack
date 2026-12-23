import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { db, ctx, perm } = vi.hoisted(() => ({
    db: { organizationPolicy: { findUnique: vi.fn() }, edgeNode: { upsert: vi.fn(), update: vi.fn() } },
    ctx: vi.fn(),
    perm: vi.fn(),
}));
vi.mock("@/lib/db", () => ({ prisma: db }));
vi.mock("@/lib/auth", () => ({ getCurrentContext: ctx }));
vi.mock("@/lib/permissions", () => ({ checkTeamPermission: perm, TeamRole: { ADMIN: "admin" } }));
vi.mock("@/modules/audit/auditService", () => ({ AuditService: { log: vi.fn() } }));

import { PATCH, POST, PUT } from "./route";

const BODY = { hardwareFingerprint: "fp", publicKey: "pem", endpoint: "https://edge.example.com" };
const post = (body: unknown) => POST(new Request("http://localhost/edge/nodes", { method: "POST", body: JSON.stringify(body) }));

describe("connecting an edge node", () => {
    afterEach(() => vi.unstubAllEnvs());
    beforeEach(() => {
        vi.clearAllMocks();
        vi.stubEnv("ENCRYPTION_KEY", "ab".repeat(32));
        ctx.mockResolvedValue({ userId: "u", teamId: "team-a" });
        perm.mockResolvedValue(true);
        db.organizationPolicy.findUnique.mockResolvedValue({ edgeNodePurchased: true });
        db.edgeNode.upsert.mockImplementation(async ({ create }: any) => ({ id: "n", ...create }));
        db.edgeNode.update.mockResolvedValue({ id: "n" });
    });

    it.each([[{ edgeNodePurchased: false }], [null]])("is refused, with nothing written, without the paid add-on (%j)", async (policy) => {
        db.organizationPolicy.findUnique.mockResolvedValue(policy);
        const res = await post({ ...BODY, edgeNodePurchased: true });
        expect(res.status).toBe(403);
        expect((await res.json()).code).toBe("PAID_FEATURE");
        expect(db.organizationPolicy.findUnique.mock.calls[0]![0].where).toEqual({ organizationId: "team-a" });
        expect(db.edgeNode.upsert).not.toHaveBeenCalled();
    });

    it("is for workspace admins", async () => {
        perm.mockResolvedValue(false);
        expect((await post(BODY)).status).toBe(403);
        expect(db.edgeNode.upsert).not.toHaveBeenCalled();
    });

    it("stores a key of its own, encrypted, and shows it once", async () => {
        const first = await (await post(BODY)).json();
        const second = await (await post(BODY)).json();
        expect(first.nodeApiKey).toMatch(/^[0-9a-f]{64}$/);
        expect(second.nodeApiKey).not.toBe(first.nodeApiKey);
        const { create, update } = db.edgeNode.upsert.mock.calls[0]![0];
        for (const row of [create, update]) {
            expect(row.apiKeyEncrypted.cipher).toBeTruthy();
            expect(JSON.stringify(row)).not.toContain(first.nodeApiKey);
        }
        expect(JSON.stringify(first.node)).not.toContain("cipher");
    });

    it.each(["", undefined, "http://edge.example.com", "http://192.168.1.50:8000", "https://10.0.0.5"])("refuses the address %s", async (endpoint) => {
        expect((await post({ ...BODY, endpoint })).status).toBe(400);
        expect(db.edgeNode.upsert).not.toHaveBeenCalled();
    });

    it("pairs the explicitly configured LAN test node outside production", async () => {
        vi.stubEnv("EDGE_LOCAL_TEST_URL", "http://10.11.1.15:8000");
        vi.stubEnv("NODE_ENV", "test");
        const res = await post({ ...BODY, endpoint: "http://10.11.1.15:8000" });
        expect(res.status).toBe(201);
        expect(db.edgeNode.upsert.mock.calls[0]![0].create.ipAddress).toBe("http://10.11.1.15:8000");
    });

    it("can be revoked without the add-on", async () => {
        db.organizationPolicy.findUnique.mockResolvedValue({ edgeNodePurchased: false });
        const res = await PATCH(new Request("http://localhost/edge/nodes", { method: "PATCH", body: JSON.stringify({ action: "revoke" }) }));
        expect(res.status).toBe(200);
        expect(db.edgeNode.update.mock.calls[0]![0].data.status).toBe("REVOKED");
    });
});

// The heartbeat now gets the exact bytes (OPEN-306), so Fastify no longer rejects bad JSON for it.
describe("edge node heartbeat", () => {
    it("answers 400 to a body that is not JSON", async () => {
        const res = await PUT(new Request("http://x/edge/nodes", { method: "PUT", body: "{nope" }));
        expect(res.status).toBe(400);
    });
});
