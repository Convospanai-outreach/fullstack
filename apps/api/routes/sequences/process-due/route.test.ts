import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const { mockContext, mockFindMember, mockRun } = vi.hoisted(() => ({
    mockContext: vi.fn(),
    mockFindMember: vi.fn(),
    mockRun: vi.fn(),
}));

vi.mock("@/lib/auth", () => ({ getCurrentContext: mockContext }));
vi.mock("@/lib/db", () => ({ prisma: { teamMember: { findFirst: mockFindMember } } }));
vi.mock("@/lib/queue", () => ({ JobQueue: { enqueue: vi.fn() } }));
vi.mock("@/modules/email-campaigner/service/sequenceService", () => ({ SequenceService: { processDue: mockRun } }));

import { POST } from "./route";

const request = () => new NextRequest("http://localhost/sequences/process-due", { method: "POST", body: JSON.stringify({ inline: true }) });

describe("POST /sequences/process-due - requires at least MEMBER", () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mockContext.mockResolvedValue({ userId: "user-1", teamId: "team-a" });
        mockRun.mockResolvedValue({ processed: 0 });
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
