import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const { mockMemory, mockAuth, mockPermission } = vi.hoisted(() => ({
    mockMemory: { findFirst: vi.fn(), update: vi.fn(), create: vi.fn(), deleteMany: vi.fn() },
    mockAuth: vi.fn(),
    mockPermission: vi.fn(),
}));
vi.mock("@/lib/db", () => ({ prisma: { agentMemory: mockMemory } }));
vi.mock("@/lib/auth", () => ({ getCurrentContext: mockAuth }));
vi.mock("@/lib/permissions", () => ({ TeamRole: { ADMIN: "admin" }, checkTeamPermission: mockPermission }));

import { POST } from "./route";

const post = (body: unknown) => POST(new NextRequest("http://localhost/settings/agent", { method: "POST", body: JSON.stringify(body) }));

describe("POST /settings/agent", () => {
    beforeEach(() => {
        vi.resetAllMocks();
        mockAuth.mockResolvedValue({ userId: "u1", teamId: "team-1" });
        mockPermission.mockResolvedValue(true);
    });

    it("clears a setting saved empty, for this team only", async () => {
        const res = await post({ key: "forbidden_words", value: "  " });
        expect(res.status).toBe(200);
        expect(mockMemory.deleteMany).toHaveBeenCalledWith({ where: { teamId: "team-1", key: "forbidden_words" } });
        expect(mockMemory.create).not.toHaveBeenCalled();
    });

    it("saves a new value", async () => {
        mockMemory.create.mockResolvedValue({ id: "m1" });
        expect((await post({ key: "forbidden_words", value: "synergy" })).status).toBe(200);
        expect(mockMemory.create).toHaveBeenCalledWith({ data: { teamId: "team-1", key: "forbidden_words", value: "synergy" } });
        expect(mockMemory.deleteMany).not.toHaveBeenCalled();
    });

    it("refuses a missing key or value, and a person who is not an admin", async () => {
        expect((await post({ key: "forbidden_words" })).status).toBe(400);
        expect((await post({ value: "" })).status).toBe(400);
        mockPermission.mockResolvedValue(false);
        expect((await post({ key: "forbidden_words", value: "" })).status).toBe(403);
        expect(mockMemory.deleteMany).not.toHaveBeenCalled();
    });
});
