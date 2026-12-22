import { beforeEach, describe, expect, it, vi } from "vitest";

const { getCurrentContext, quietLeads } = vi.hoisted(() => ({ getCurrentContext: vi.fn(), quietLeads: vi.fn() }));
vi.mock("@/lib/auth", () => ({ getCurrentContext }));
vi.mock("@/lib/permissions", () => ({ authorizeRole: vi.fn().mockResolvedValue(true), TeamRole: { MEMBER: "MEMBER" } }));
vi.mock("@/modules/lead-stage/leadStageRules", () => ({ quietLeads }));

import { authorizeRole } from "@/lib/permissions";
import { GET } from "./route";

describe("GET /lead-stages/quiet", () => {
    beforeEach(() => {
        vi.clearAllMocks();
        getCurrentContext.mockResolvedValue({ userId: "user-1", teamId: "team-1" });
        quietLeads.mockResolvedValue([{ leadId: "lead-1", quietDays: 20 }]);
    });

    it("answers for the signed-in person's own team", async () => {
        const res = await GET();

        expect(res.status).toBe(200);
        expect(await res.json()).toEqual({ leads: [{ leadId: "lead-1", quietDays: 20 }] });
        expect(authorizeRole).toHaveBeenCalledWith("user-1", "team-1", "MEMBER");
        expect(quietLeads).toHaveBeenCalledWith("team-1");
    });

    it("refuses someone without a team", async () => {
        getCurrentContext.mockResolvedValue({ userId: "user-1", teamId: null });

        expect((await GET()).status).toBe(401);
        expect(quietLeads).not.toHaveBeenCalled();
    });
});
