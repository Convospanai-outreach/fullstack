import { beforeEach, describe, expect, it, vi } from "vitest";

const { mockContext, mockRole } = vi.hoisted(() => ({ mockContext: vi.fn(), mockRole: vi.fn() }));
vi.mock("@/lib/auth", () => ({ getCurrentContextFromRequest: mockContext }));
vi.mock("@/lib/permissions", async () => {
    const actual = await vi.importActual<typeof import("@/lib/permissions")>("@/lib/permissions");
    return { ...actual, getTeamRole: mockRole };
});
vi.mock("@/lib/authzDenied", () => ({ logAuthzDenied: vi.fn() }));

import { isViewerWriteBlocked, viewerMayWrite } from "./viewerWriteGuard";

const req = new Request("https://api.example/x", { method: "POST" });

describe("viewerMayWrite", () => {
    it("never restricts reads", () => {
        expect(viewerMayWrite("GET", "/leads")).toBe(true);
        expect(viewerMayWrite("HEAD", "/campaigns/[id]")).toBe(true);
    });

    it("closes writes by default", () => {
        for (const [method, path] of [
            ["POST", "/icp-builder/create"], ["PUT", "/icp-builder/[id]"], ["DELETE", "/icp-builder/[id]"],
            ["PATCH", "/pipeline/tasks/[id]"], ["POST", "/meetings"], ["PUT", "/settings/notifications/slack"],
            ["POST", "/authority-we-just-made-up"],
        ]) expect(viewerMayWrite(method, path), `${method} ${path}`).toBe(false);
    });

    it("leaves a viewer their own account, notifications and help", () => {
        for (const [method, path] of [
            ["PUT", "/user/profile"], ["POST", "/settings/notifications"], ["PATCH", "/notifications"],
            ["PATCH", "/notifications/[id]"], ["POST", "/assistant/answer"], ["POST", "/errors/client"], ["POST", "/support/contact"],
        ]) expect(viewerMayWrite(method, path), `${method} ${path}`).toBe(true);
    });
});

describe("isViewerWriteBlocked", () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mockContext.mockResolvedValue({ userId: "u1", teamId: "t1" });
    });

    it("blocks a viewer's write and checks the role in the workspace the request acts on", async () => {
        mockRole.mockResolvedValue("viewer");
        expect(await isViewerWriteBlocked(req, "POST", "/meetings")).toBe(true);
        expect(mockRole).toHaveBeenCalledWith("u1", "t1");
    });

    it.each(["member", "admin", "owner", null])("lets role %s through", async (role) => {
        mockRole.mockResolvedValue(role);
        expect(await isViewerWriteBlocked(req, "POST", "/meetings")).toBe(false);
    });

    it("does not look anything up for a read or an allowed path", async () => {
        mockRole.mockResolvedValue("viewer");
        expect(await isViewerWriteBlocked(req, "GET", "/meetings")).toBe(false);
        expect(await isViewerWriteBlocked(req, "PUT", "/user/profile")).toBe(false);
        expect(mockContext).not.toHaveBeenCalled();
    });

    it("leaves a caller with no team, or an unresolvable one, to the handler", async () => {
        mockContext.mockResolvedValueOnce({ userId: "u1", teamId: null });
        expect(await isViewerWriteBlocked(req, "POST", "/meetings")).toBe(false);
        mockContext.mockRejectedValueOnce(new Error("pick a workspace"));
        expect(await isViewerWriteBlocked(req, "POST", "/meetings")).toBe(false);
        expect(mockRole).not.toHaveBeenCalled();
    });
});
