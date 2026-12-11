import { beforeEach, describe, expect, it, vi } from "vitest";

// PATCH and DELETE /api/leads/[id] only checked for a signed-in team member,
// so a read-only VIEWER could edit or delete leads.

const { mockLead, mockTeamMember, mockDeleteLeads } = vi.hoisted(() => ({
    mockDeleteLeads: vi.fn(),
    mockLead: { updateMany: vi.fn(), findUnique: vi.fn() },
    mockTeamMember: { findFirst: vi.fn() },
}));

vi.mock("@/lib/auth", () => ({
    getCurrentContext: vi.fn(async () => ({ userId: "user-1", teamId: "team-1" })),
}));
// @/lib/permissions is deliberately real: the role comes from the mocked membership row.
vi.mock("@/lib/db", () => ({ prisma: { lead: mockLead, teamMember: mockTeamMember } }));

vi.mock("@/lib/crm/deleteLeads", () => ({ deleteLeads: mockDeleteLeads }));

import { DELETE, PATCH } from "@/app/api/leads/[id]/route";

const context = { params: Promise.resolve({ id: "lead-1" }) };

function request(method: "PATCH" | "DELETE") {
    return new Request("http://localhost/api/leads/lead-1", {
        method,
        headers: { "Content-Type": "application/json" },
        ...(method === "PATCH" && { body: JSON.stringify({ company: "Example Co" }) }),
    });
}

describe("/api/leads/[id] team role", () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mockLead.updateMany.mockResolvedValue({ count: 1 });
        mockDeleteLeads.mockResolvedValue({ count: 1 });
        mockLead.findUnique.mockResolvedValue({ id: "lead-1", teamId: "team-1" });
    });

    it("refuses a viewer's DELETE", async () => {
        mockTeamMember.findFirst.mockResolvedValue({ role: "viewer" });
        const res = await DELETE(request("DELETE"), context);
        expect(res.status).toBe(403);
        expect(mockDeleteLeads).not.toHaveBeenCalled();
    });

    it("refuses a viewer's PATCH", async () => {
        mockTeamMember.findFirst.mockResolvedValue({ role: "viewer" });
        const res = await PATCH(request("PATCH"), context);
        expect(res.status).toBe(403);
        expect(mockLead.updateMany).not.toHaveBeenCalled();
    });

    it("still lets a member PATCH and DELETE", async () => {
        mockTeamMember.findFirst.mockResolvedValue({ role: "member" });
        expect((await PATCH(request("PATCH"), context)).status).toBe(200);
        expect((await DELETE(request("DELETE"), context)).status).toBe(200);
        expect(mockDeleteLeads).toHaveBeenCalledWith("team-1", ["lead-1"]);
    });
});
