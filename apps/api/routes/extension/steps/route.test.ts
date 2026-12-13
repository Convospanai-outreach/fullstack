import { beforeEach, describe, expect, it, vi } from "vitest";

const mockValidateExtensionAuth = vi.fn();
const mockListDue = vi.fn();
const mockComplete = vi.fn();
const mockDraft = vi.fn();
const mockCheckTeamPermission = vi.fn();

const week = { invites: 3, accepted: 1, replies: 0 };
vi.mock("@/services/linkedInQueue", () => ({
    inviteSlots: async () => ({ cap: 50, left: 10 }),
    linkedInCounts: async () => ({ week, month: week }),
    recentLinkedInContacts: async (userId: string, teamId: string) => [{ leadId: `${userId}:${teamId}` }],
}));
vi.mock("../_lib/auth", () => ({ validateExtensionAuth: mockValidateExtensionAuth }));
vi.mock("@/lib/permissions", () => ({ checkTeamPermission: mockCheckTeamPermission, TeamRole: { MEMBER: "MEMBER" } }));
vi.mock("@/services/extensionLeadCaptureService", () => ({
    listDueLinkedInSteps: mockListDue,
    completeLinkedInStep: mockComplete,
    writeLinkedInStepDraft: mockDraft,
}));

const get = () => new Request("http://localhost/api/extension/steps") as any;
const post = () => new Request("http://localhost/api/extension/steps/run-1/done", { method: "POST" }) as any;
const params = { params: Promise.resolve({ id: "run-1" }) };

describe("extension due steps routes", () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mockValidateExtensionAuth.mockResolvedValue({
            ok: true,
            user: { id: "user-1", email: "u@example.com", name: "User", memberships: [{ teamId: "team-a" }] },
            teamIds: ["team-a"],
        });
        mockCheckTeamPermission.mockResolvedValue(true);
        mockListDue.mockResolvedValue([{ runId: "run-1", name: "Jane Doe" }]);
        mockComplete.mockResolvedValue({ success: true, action: "Send invitation", sequenceResumed: true });
        mockDraft.mockResolvedValue({ success: true, action: "Send chat message", message: "Hi Jane" });
    });

    it("lists the steps waiting on the signed-in person in the token's team", async () => {
        const { GET } = await import("./route");
        const response = await GET(get());

        expect(response.status).toBe(200);
        expect(await response.json()).toEqual({
            success: true,
            steps: [{ runId: "run-1", name: "Jane Doe" }],
            recent: [{ leadId: "user-1:team-a" }],
            queue: { weeklyInviteCap: 50, heldBack: 0, heldRunIds: [], truncated: false, week, month: week },
        });
        expect(mockListDue).toHaveBeenCalledWith("team-a", "user-1", expect.objectContaining({ inviteSlots: 10 }));
    });

    it("lists nothing without a valid token", async () => {
        mockValidateExtensionAuth.mockResolvedValue({ ok: false, status: 401, code: "INVALID_TOKEN", error: "Invalid token" });
        const { GET } = await import("./route");
        const response = await GET(get());

        expect(response.status).toBe(401);
        expect(mockListDue).not.toHaveBeenCalled();
    });

    it("marks a step done for the signed-in person", async () => {
        const { POST } = await import("./[id]/done/route");
        const response = await POST(post(), params);

        expect(response.status).toBe(200);
        expect(await response.json()).toEqual({ success: true, action: "Send invitation", sequenceResumed: true });
        expect(mockComplete).toHaveBeenCalledWith({ teamId: "team-a", userId: "user-1", runId: "run-1" });
    });

    it("does not let a viewer mark a step done", async () => {
        mockCheckTeamPermission.mockResolvedValue(false);
        const { POST } = await import("./[id]/done/route");
        const response = await POST(post(), params);

        expect(response.status).toBe(403);
        expect(mockCheckTeamPermission).toHaveBeenCalledWith("user-1", "team-a", "MEMBER");
        expect(mockComplete).not.toHaveBeenCalled();
    });

    it("answers 404 for a step that is no longer waiting", async () => {
        mockComplete.mockRejectedValue(new Error("Step not found"));
        const { POST } = await import("./[id]/done/route");
        const response = await POST(post(), params);

        expect(response.status).toBe(404);
    });

    it("writes a fresh draft for the signed-in person's step", async () => {
        const { POST } = await import("./[id]/draft/route");
        const response = await POST(post(), params);

        expect(response.status).toBe(200);
        expect(await response.json()).toEqual({ success: true, action: "Send chat message", message: "Hi Jane" });
        expect(mockDraft).toHaveBeenCalledWith({ teamId: "team-a", userId: "user-1", runId: "run-1" });
    });

    it("writes no draft without a valid token or for a viewer", async () => {
        const { POST } = await import("./[id]/draft/route");
        mockValidateExtensionAuth.mockResolvedValueOnce({ ok: false, status: 401, code: "INVALID_TOKEN", error: "Invalid token" });
        expect((await POST(post(), params)).status).toBe(401);
        mockCheckTeamPermission.mockResolvedValueOnce(false);
        expect((await POST(post(), params)).status).toBe(403);
        expect(mockDraft).not.toHaveBeenCalled();
    });

    it("answers 402 when the workspace is out of credits", async () => {
        mockDraft.mockRejectedValue(new Error("Insufficient credits for this action"));
        const { POST } = await import("./[id]/draft/route");
        const response = await POST(post(), params);

        expect(response.status).toBe(402);
        expect((await response.json()).code).toBe("INSUFFICIENT_CREDITS");
    });

    it("answers 404 for a step that is not waiting and 422 for one with nothing to write", async () => {
        const { POST } = await import("./[id]/draft/route");
        mockDraft.mockRejectedValueOnce(new Error("Step not found"));
        expect((await POST(post(), params)).status).toBe(404);
        mockDraft.mockRejectedValueOnce(new Error("This step has no message to write"));
        expect((await POST(post(), params)).status).toBe(422);
    });

    it("does not pass an unexpected error's text on to the extension", async () => {
        mockDraft.mockRejectedValue(new Error("provider timeout at 10.0.0.5"));
        const { POST } = await import("./[id]/draft/route");
        const response = await POST(post(), params);

        expect(response.status).toBe(500);
        expect((await response.json()).error).toBe("Couldn't write a draft right now. Try again.");
    });
});
