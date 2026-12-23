import { beforeEach, describe, expect, it, vi } from "vitest";

const { getCurrentContext, previewStageRules } = vi.hoisted(() => ({ getCurrentContext: vi.fn(), previewStageRules: vi.fn() }));
vi.mock("@/lib/auth", () => ({ getCurrentContext }));
vi.mock("@/lib/permissions", () => ({ authorizeRole: vi.fn().mockResolvedValue(true), TeamRole: { MEMBER: "MEMBER" } }));
vi.mock("@/modules/lead-stage/leadStageRules", () => ({ previewStageRules }));

import { authorizeRole } from "@/lib/permissions";
import { GET } from "./route";

describe("GET /lead-stages/preview", () => {
    beforeEach(() => {
        vi.clearAllMocks();
        getCurrentContext.mockResolvedValue({ userId: "user-1", teamId: "team-1" });
        previewStageRules.mockResolvedValue({ rulesOn: false, moveCount: 0 });
    });

    it("answers for the signed-in person's own team", async () => {
        const res = await GET();

        expect(res.status).toBe(200);
        expect(await res.json()).toEqual({ rulesOn: false, moveCount: 0 });
        expect(authorizeRole).toHaveBeenCalledWith("user-1", "team-1", "MEMBER");
        expect(previewStageRules).toHaveBeenCalledWith("team-1");
    });

    it("refuses someone without a team", async () => {
        getCurrentContext.mockResolvedValue({ userId: "user-1", teamId: null });

        expect((await GET()).status).toBe(401);
        expect(previewStageRules).not.toHaveBeenCalled();
    });
});
