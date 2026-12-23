import { beforeEach, describe, expect, it, vi } from "vitest";

const { mockGetCurrentContext, mockPrisma, mockAdvance } = vi.hoisted(() => ({
    mockGetCurrentContext: vi.fn(),
    mockAdvance: vi.fn(),
    mockPrisma: {
        meeting: { findMany: vi.fn(), create: vi.fn() },
        lead: { findFirst: vi.fn() },
    },
}));

vi.mock("@/lib/auth", () => ({ getCurrentContext: mockGetCurrentContext }));
vi.mock("@/lib/db", () => ({ prisma: mockPrisma }));
vi.mock("@/lib/crm/leadStageTransitions", () => ({ advanceLeadAfterMeetingScheduled: mockAdvance }));

function postRequest(body: unknown) {
    return new Request("http://localhost/meetings", { method: "POST", body: JSON.stringify(body) });
}

function validBody(overrides: Record<string, unknown> = {}) {
    return {
        title: "Intro call",
        startTime: "2026-01-01T10:00:00.000Z",
        endTime: "2026-01-01T10:30:00.000Z",
        ...overrides,
    };
}

describe("POST /meetings", () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mockGetCurrentContext.mockResolvedValue({ userId: "user-1", teamId: "team-1" });
    });

    it("rejects a leadId belonging to another team", async () => {
        mockPrisma.lead.findFirst.mockResolvedValue(null);
        const { POST } = await import("./route");

        const response = await POST(postRequest(validBody({ leadId: "other-teams-lead" })) as any);

        expect(response.status).toBe(404);
        expect(mockPrisma.lead.findFirst).toHaveBeenCalledWith({
            where: { id: "other-teams-lead", teamId: "team-1" },
            select: { id: true },
        });
        expect(mockPrisma.meeting.create).not.toHaveBeenCalled();
    });

    it("creates a meeting for a leadId belonging to the caller's own team", async () => {
        mockPrisma.lead.findFirst.mockResolvedValue({ id: "own-lead" });
        mockPrisma.meeting.create.mockResolvedValue({ id: "meeting-1" });
        const { POST } = await import("./route");

        const response = await POST(postRequest(validBody({ leadId: "own-lead" })) as any);

        expect(response.status).toBe(200);
        expect(mockPrisma.meeting.create).toHaveBeenCalledWith(
            expect.objectContaining({ data: expect.objectContaining({ leadId: "own-lead", teamId: "team-1" }) })
        );
    });

    it("creates a meeting with no leadId without checking lead ownership", async () => {
        mockPrisma.meeting.create.mockResolvedValue({ id: "meeting-1" });
        const { POST } = await import("./route");

        const response = await POST(postRequest(validBody()) as any);

        expect(response.status).toBe(200);
        expect(mockPrisma.lead.findFirst).not.toHaveBeenCalled();
    });

    it("moves the lead to meeting-scheduled when a meeting is created for it", async () => {
        mockPrisma.lead.findFirst.mockResolvedValue({ id: "own-lead" });
        mockPrisma.meeting.create.mockResolvedValue({ id: "meeting-1" });
        const { POST } = await import("./route");

        await POST(postRequest(validBody({ leadId: "own-lead" })) as any);

        expect(mockAdvance).toHaveBeenCalledWith(mockPrisma, { leadId: "own-lead", teamId: "team-1", userId: "user-1" });
    });

    it("does not touch any lead when the meeting has no leadId", async () => {
        mockPrisma.meeting.create.mockResolvedValue({ id: "meeting-1" });
        const { POST } = await import("./route");

        await POST(postRequest(validBody()) as any);

        expect(mockAdvance).not.toHaveBeenCalled();
    });

    it("still returns the meeting when the stage move fails", async () => {
        mockPrisma.lead.findFirst.mockResolvedValue({ id: "own-lead" });
        mockPrisma.meeting.create.mockResolvedValue({ id: "meeting-1" });
        mockAdvance.mockRejectedValue(new Error("db down"));
        const { POST } = await import("./route");

        const response = await POST(postRequest(validBody({ leadId: "own-lead" })) as any);

        expect(response.status).toBe(200);
    });
});
