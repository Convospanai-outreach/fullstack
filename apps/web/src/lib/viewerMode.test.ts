import { beforeEach, describe, expect, it, vi } from "vitest";

const { ctx, role } = vi.hoisted(() => ({ ctx: vi.fn(), role: vi.fn() }));
vi.mock("@/lib/auth", () => ({ getCurrentContext: ctx }));
vi.mock("@/lib/permissions", async () => {
    const actual = await vi.importActual<typeof import("@/lib/permissions")>("@/lib/permissions");
    return { ...actual, getTeamRole: role };
});

import { isViewOnlyMember } from "./viewerMode";

describe("isViewOnlyMember", () => {
    beforeEach(() => {
        vi.clearAllMocks();
        ctx.mockResolvedValue({ userId: "u1", teamId: "t1" });
    });

    it("is true only for a viewer", async () => {
        role.mockResolvedValue("viewer");
        expect(await isViewOnlyMember()).toBe(true);
        for (const r of ["member", "admin", "owner", null]) {
            role.mockResolvedValue(r);
            expect(await isViewOnlyMember()).toBe(false);
        }
    });

    it("is false with no workspace, or when the lookup fails", async () => {
        ctx.mockResolvedValueOnce({ userId: "u1", teamId: null });
        expect(await isViewOnlyMember()).toBe(false);
        ctx.mockRejectedValueOnce(new Error("db down"));
        expect(await isViewOnlyMember()).toBe(false);
    });
});
