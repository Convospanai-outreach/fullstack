import { beforeEach, describe, expect, it, vi } from "vitest";

const { mockGetContext, mockRole, svc } = vi.hoisted(() => ({
    mockGetContext: vi.fn(),
    mockRole: vi.fn(),
    svc: { create: vi.fn(), update: vi.fn(), delete: vi.fn() },
}));

vi.mock("@/lib/auth", () => ({ getCurrentContextFromRequest: mockGetContext }));
vi.mock("@/lib/permissions", async () => {
    const actual = await vi.importActual<typeof import("@/lib/permissions")>("@/lib/permissions");
    return { ...actual, forbiddenUnlessRole: mockRole };
});
vi.mock("../service/icpService", () => ({ icpService: svc }));

import { POST } from "./create";
import { PUT } from "./[id]/update";
import { DELETE } from "./[id]/delete";

const PARAMS = { params: Promise.resolve({ id: "icp-1" }) };
const req = (method: string) =>
    new Request("https://app.example/api/icps", { method, headers: { "content-type": "application/json" }, body: method === "DELETE" ? undefined : "{}" });
const FORBIDDEN = Response.json({ error: "Insufficient permissions" }, { status: 403 });

describe("ICP writes need the member role", () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mockGetContext.mockResolvedValue({ userId: "u1", teamId: "t1" });
        svc.create.mockResolvedValue({ id: "icp-1" });
        svc.update.mockResolvedValue({ id: "icp-1" });
        svc.delete.mockResolvedValue(true);
    });

    it("refuses a view-only member on create, update and delete without touching the audience", async () => {
        mockRole.mockResolvedValue(FORBIDDEN);
        expect((await POST(req("POST"))).status).toBe(403);
        expect((await PUT(req("PUT"), PARAMS)).status).toBe(403);
        expect((await DELETE(req("DELETE"), PARAMS)).status).toBe(403);
        expect(svc.create).not.toHaveBeenCalled();
        expect(svc.update).not.toHaveBeenCalled();
        expect(svc.delete).not.toHaveBeenCalled();
    });

    it("lets a member through, checking the member role", async () => {
        mockRole.mockResolvedValue(null);
        expect((await POST(req("POST"))).status).toBe(200);
        expect((await PUT(req("PUT"), PARAMS)).status).toBe(200);
        expect((await DELETE(req("DELETE"), PARAMS)).status).toBe(200);
        expect(mockRole).toHaveBeenCalledTimes(3);
        expect(mockRole).toHaveBeenNthCalledWith(1, "u1", "t1", "member");
        expect(mockRole).toHaveBeenNthCalledWith(2, "u1", "t1", "member");
        expect(mockRole).toHaveBeenNthCalledWith(3, "u1", "t1", "member");
    });
});
