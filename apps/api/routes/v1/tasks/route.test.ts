import { beforeEach, describe, expect, it, vi } from "vitest";

const { mockAuthorizeApiKey, mockPrisma, mockRateLimit } = vi.hoisted(() => ({
    mockAuthorizeApiKey: vi.fn(),
    mockRateLimit: vi.fn(),
    mockPrisma: {
        task: { create: vi.fn(), findMany: vi.fn(), count: vi.fn() },
        teamMember: { findFirst: vi.fn() },
        lead: { findFirst: vi.fn() },
    },
}));

vi.mock("@/lib/apiAuth", () => ({ authorizeApiKey: mockAuthorizeApiKey }));
vi.mock("@/lib/db", () => ({ prisma: mockPrisma }));
vi.mock("@/lib/apiRateLimit", () => ({
    checkApiRateLimit: mockRateLimit,
    rateLimitResponse: () => new Response(null, { status: 429 }),
}));

import { GET, POST } from "./route";

const post = (body: unknown) =>
    POST(new Request("http://localhost/v1/tasks", { method: "POST", body: typeof body === "string" ? body : JSON.stringify(body) }) as any);

beforeEach(() => {
    vi.clearAllMocks();
    mockAuthorizeApiKey.mockResolvedValue({ ok: true, context: { keyId: "key-a", teamId: "team-a", scopes: [] } });
    mockRateLimit.mockResolvedValue({ success: true });
    mockPrisma.teamMember.findFirst.mockResolvedValue({ userId: "owner-1" });
    mockPrisma.task.create.mockResolvedValue({ id: "task-1" });
    mockPrisma.task.findMany.mockResolvedValue([{ id: "task-1" }]);
    mockPrisma.task.count.mockResolvedValue(1);
});

describe("GET /v1/tasks", () => {
    it("lists the team's to-do tasks, filtered by status and priority as documented", async () => {
        const res = await GET(new Request("http://localhost/v1/tasks?status=todo&priority=HIGH") as any);

        expect(mockPrisma.task.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { teamId: "team-a", status: "TODO", priority: "HIGH" } }));
        expect(await res.json()).toEqual({ data: [{ id: "task-1" }], meta: { limit: 10, offset: 0, total: 1, hasMore: false } });
    });
});

describe("POST /v1/tasks", () => {
    it("adds a to-do task for the workspace owner", async () => {
        const res = await post({ title: "Call Asha", description: "About pricing", priority: "high", dueDate: "2027-01-05T10:00:00Z" });

        expect(res.status).toBe(201);
        expect(mockPrisma.teamMember.findFirst).toHaveBeenCalledWith(expect.objectContaining({
            where: { teamId: "team-a", role: "owner", status: "active", userId: { not: null } },
        }));
        expect(mockPrisma.task.create).toHaveBeenCalledWith({
            data: {
                teamId: "team-a", userId: "owner-1", title: "Call Asha", description: "About pricing",
                priority: "HIGH", dueDate: new Date("2027-01-05T10:00:00Z"), leadId: undefined,
            },
        });
    });

    it("still accepts `goal` as the title, which earlier callers send", async () => {
        await post({ goal: "Find 10 leads" });
        expect(mockPrisma.task.create.mock.calls[0][0].data).toMatchObject({ title: "Find 10 leads", priority: "MEDIUM" });
    });

    it.each([
        ["no title", {}],
        ["a body that is not JSON", "nope"],
        ["an unknown priority", { title: "x", priority: "URGENT" }],
        ["a bad date", { title: "x", dueDate: "soon" }],
        ["an empty lead id", { title: "x", leadId: "" }],
    ])("refuses %s", async (_name, body) => {
        expect((await post(body)).status).toBe(400);
        expect(mockPrisma.task.create).not.toHaveBeenCalled();
    });

    it("refuses a lead that belongs to another team", async () => {
        mockPrisma.lead.findFirst.mockResolvedValue(null);
        expect((await post({ title: "x", leadId: "foreign" })).status).toBe(400);
        expect(mockPrisma.lead.findFirst).toHaveBeenCalledWith(expect.objectContaining({ where: { id: "foreign", teamId: "team-a" } }));
        expect(mockPrisma.task.create).not.toHaveBeenCalled();
    });

    it("says so when the workspace has no owner to give the task to", async () => {
        mockPrisma.teamMember.findFirst.mockResolvedValue(null);
        expect((await post({ title: "x" })).status).toBe(409);
        expect(mockPrisma.task.create).not.toHaveBeenCalled();
    });

    it("is rate limited like the other write endpoints", async () => {
        mockRateLimit.mockResolvedValue({ success: false, resetIn: 5 });
        expect((await post({ title: "x" })).status).toBe(429);
    });
});
