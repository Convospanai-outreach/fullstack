import { beforeEach, describe, expect, it, vi } from "vitest";

const { ctx, role, prisma } = vi.hoisted(() => ({
    ctx: vi.fn(),
    role: vi.fn(),
    prisma: new Proxy({}, { get: () => { throw new Error("a view-only member must not reach the database"); } }),
}));

vi.mock("@/lib/auth", () => ({ getCurrentContext: ctx }));
vi.mock("@/lib/permissions", async () => {
    const actual = await vi.importActual<typeof import("@/lib/permissions")>("@/lib/permissions");
    return { ...actual, checkTeamPermission: role };
});
vi.mock("@/lib/db", () => ({ prisma }));

const params = { params: Promise.resolve({ id: "x-1" }) };
const post = (body: unknown = {}) => new Request("https://web.example/api/x", { method: "POST", body: JSON.stringify(body), headers: { "content-type": "application/json" } }) as never;

const routes: Array<[string, () => Promise<Response>]> = [
    ["POST /leads", async () => (await import("./leads/route")).POST(post({ fullName: "A", email: "a@b.co" }))],
    ["POST /leads/[id]/follow-up", async () => (await import("./leads/[id]/follow-up/route")).POST(post(), params)],
    ["POST /integrations/resend/test", async () => (await import("./integrations/resend/test/route")).POST(post({ apiKey: "k", email: "a@b.co", recipientEmail: "c@d.co" }))],
    ["POST /integrations/smtp/test", async () => (await import("./integrations/smtp/test/route")).POST(post({ host: "h", port: 25, user: "u", password: "p", email: "a@b.co", recipientEmail: "c@d.co" }))],
    ["POST /orchestrator/agents/[id]/run", async () => (await import("./orchestrator/agents/[id]/run/route")).POST(post(), params)],
    ["POST /orchestrator/agents/[id]/stop", async () => (await import("./orchestrator/agents/[id]/stop/route")).POST(post(), params)],
    ["POST /overseer/nudges/[id]", async () => (await import("./overseer/nudges/[id]/route")).POST(post({ action: "DISMISSED" }), params)],
    ["POST /studio/config", async () => (await import("./studio/config/route")).POST(post({ formality: 3 }))],
    ["POST /extension/token", async () => (await import("./extension/token/route")).POST()],
];

describe("web routes that change things refuse a view-only member", () => {
    beforeEach(() => {
        vi.clearAllMocks();
        ctx.mockResolvedValue({ userId: "u1", teamId: "t1" });
        role.mockResolvedValue(false);
    });

    it.each(routes)("%s", async (_name, call) => {
        const res = await call();
        expect(res.status).toBe(403);
        expect(role).toHaveBeenCalledWith("u1", "t1", "member");
    });
});
