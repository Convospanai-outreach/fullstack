import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const { mockContext, mockFindMember, mockRun } = vi.hoisted(() => ({
    mockContext: vi.fn(),
    mockFindMember: vi.fn(),
    mockRun: vi.fn(),
}));

vi.mock("@/lib/auth", () => ({ getCurrentContext: mockContext }));
vi.mock("@/lib/db", () => ({ prisma: { teamMember: { findFirst: mockFindMember } } }));
vi.mock("@/lib/workflowService", () => ({ WorkflowService: { startWorkflow: mockRun } }));

import { POST } from "./route";

const request = () => new NextRequest("http://localhost/workflow/execute", { method: "POST", body: JSON.stringify({ workflowId: "wf-1", payload: { leadId: "lead-1" } }) });

describe("POST /workflow/execute - requires at least MEMBER", () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mockContext.mockResolvedValue({ userId: "user-1", teamId: "team-a" });
        mockRun.mockResolvedValue("run-1");
    });

    it("refuses a viewer", async () => {
        mockFindMember.mockResolvedValue({ role: "viewer" });

        const res = await POST(request());

        expect(res.status).toBe(403);
        expect(mockRun).not.toHaveBeenCalled();
    });

    it("lets a member through", async () => {
        mockFindMember.mockResolvedValue({ role: "member" });

        const res = await POST(request());

        expect(res.status).toBe(200);
        expect(mockRun).toHaveBeenCalled();
    });
});
