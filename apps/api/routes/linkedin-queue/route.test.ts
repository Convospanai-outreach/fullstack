import { describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { APIError } from "@/lib/apiResponse";

const { context } = vi.hoisted(() => ({ context: vi.fn() }));

vi.mock("@/lib/auth", () => ({ getCurrentContextFromRequest: context }));
vi.mock("@/services/linkedInQueue", () => ({ getWeeklyInviteCap: vi.fn(), linkedInCounts: vi.fn() }));

import { GET } from "./route";

describe("web LinkedIn counts", () => {
    it("says to choose a workspace instead of failing", async () => {
        context.mockRejectedValue(new APIError("Multiple teams found.", 409, "WORKSPACE_SELECTION_REQUIRED"));

        const response = await GET(new NextRequest("http://localhost/api/linkedin-queue"));

        expect(response.status).toBe(409);
        expect(await response.json()).toEqual({ error: "Multiple teams found.", code: "WORKSPACE_SELECTION_REQUIRED" });
    });
});
